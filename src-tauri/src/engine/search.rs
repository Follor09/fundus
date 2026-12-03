use std::cmp::Ordering;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use super::{Index, lower_path};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub text: String,
    pub kind: String,
    pub extensions: Vec<String>,
    pub match_path: bool,
    pub sort: String,
    pub ascending: bool,
    pub limit: usize,
}

impl Default for SearchQuery {
    fn default() -> Self {
        Self {
            text: String::new(),
            kind: "any".into(),
            extensions: Vec::new(),
            match_path: false,
            sort: "name".into(),
            ascending: true,
            limit: 200,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub name: String,
    pub path: String,
    pub parent: String,
    pub size: u64,
    pub modified_ms: i64,
    pub is_dir: bool,
    pub ext: String,
}

#[derive(Clone, Debug)]
pub struct SearchOutcome {
    pub hits: Vec<SearchHit>,
    pub total: usize,
    pub elapsed_us: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Any,
    File,
    Dir,
    None,
}

enum Term {
    Substring(String),
    Glob(String),
    Path(String),
}

#[derive(Clone, Copy)]
enum Sort {
    Name,
    Path,
    Date,
    Size,
}

struct Parsed {
    terms: Vec<Term>,
    kind: Option<Kind>,
    extensions: Vec<String>,
}

pub fn search(index: &Index, query: &SearchQuery) -> SearchOutcome {
    let started = Instant::now();
    let parsed = parse(&query.text);
    let mut extensions = query
        .extensions
        .iter()
        .map(|ext| ext.trim().trim_start_matches('.').to_lowercase())
        .filter(|ext| !ext.is_empty())
        .collect::<Vec<_>>();
    extensions.extend(parsed.extensions);
    let kind = merge_kind(parse_kind(&query.kind), parsed.kind);
    let sort = parse_sort(&query.sort);
    let limit = query.limit.clamp(1, 500);
    let active = !parsed.terms.is_empty() || !extensions.is_empty() || kind != Kind::Any;
    if !active || kind == Kind::None {
        return SearchOutcome {
            hits: Vec::new(),
            total: 0,
            elapsed_us: started.elapsed().as_micros() as u64,
        };
    }
    let mut matches: Vec<u32> = Vec::new();
    for (id, entry) in index.entries.iter().enumerate() {
        if !entry.alive {
            continue;
        }
        if !kind_ok(kind, entry.is_dir) {
            continue;
        }
        if !extensions.is_empty()
            && (entry.is_dir || !extensions.iter().any(|ext| ext == &entry.ext))
        {
            continue;
        }
        if !terms_ok(&parsed.terms, entry, query.match_path) {
            continue;
        }
        matches.push(id as u32);
    }
    let total = matches.len();
    if matches.len() > limit {
        let nth = limit - 1;
        matches.select_nth_unstable_by(nth, |a, b| cmp_hits(index, *a, *b, sort, query.ascending));
        matches.truncate(limit);
    }
    matches.sort_by(|a, b| cmp_hits(index, *a, *b, sort, query.ascending));
    let hits = matches
        .into_iter()
        .map(|id| {
            let entry = &index.entries[id as usize];
            SearchHit {
                name: entry.name.clone(),
                path: index.display_path(entry),
                parent: index.parent_path(entry),
                size: entry.size,
                modified_ms: entry.modified_ms,
                is_dir: entry.is_dir,
                ext: entry.ext.clone(),
            }
        })
        .collect();
    SearchOutcome {
        hits,
        total,
        elapsed_us: started.elapsed().as_micros() as u64,
    }
}

fn terms_ok(terms: &[Term], entry: &super::Entry, match_path: bool) -> bool {
    terms.iter().all(|term| match term {
        Term::Substring(needle) => {
            entry.name_lower.contains(needle) || (match_path && entry.path_lower.contains(needle))
        }
        Term::Glob(pattern) => glob_match(pattern, &entry.name_lower),
        Term::Path(needle) => entry.path_lower.contains(needle),
    })
}

fn kind_ok(kind: Kind, is_dir: bool) -> bool {
    match kind {
        Kind::Any => true,
        Kind::File => !is_dir,
        Kind::Dir => is_dir,
        Kind::None => false,
    }
}

fn cmp_hits(index: &Index, a: u32, b: u32, sort: Sort, ascending: bool) -> Ordering {
    let left = &index.entries[a as usize];
    let right = &index.entries[b as usize];
    let primary = match sort {
        Sort::Name => left
            .name_lower
            .cmp(&right.name_lower)
            .then(left.path_lower.cmp(&right.path_lower)),
        Sort::Path => left.path_lower.cmp(&right.path_lower),
        Sort::Date => left
            .modified_ms
            .cmp(&right.modified_ms)
            .then(left.path_lower.cmp(&right.path_lower)),
        Sort::Size => left
            .size
            .cmp(&right.size)
            .then(left.path_lower.cmp(&right.path_lower)),
    };
    let ordered = if ascending {
        primary
    } else {
        primary.reverse()
    };
    ordered.then(a.cmp(&b))
}

fn parse(text: &str) -> Parsed {
    let mut terms = Vec::new();
    let mut kind = None;
    let mut extensions = Vec::new();
    for raw in split_terms(text) {
        let lower = lower_path(&raw);
        if let Some(rest) = lower.strip_prefix("ext:") {
            for part in rest.split([',', ';']) {
                let ext = part.trim().trim_start_matches('.');
                if !ext.is_empty() {
                    extensions.push(ext.to_string());
                }
            }
            continue;
        }
        if let Some(rest) = lower
            .strip_prefix("type:")
            .or_else(|| lower.strip_prefix("typ:"))
        {
            let next = match rest {
                "file" | "files" | "datei" | "dateien" => Kind::File,
                "dir" | "folder" | "folders" | "ordner" => Kind::Dir,
                _ => Kind::None,
            };
            kind = Some(match kind {
                Some(previous) if previous != next => Kind::None,
                _ => next,
            });
            continue;
        }
        if let Some(rest) = lower.strip_prefix("path:") {
            if !rest.is_empty() {
                terms.push(Term::Path(rest.to_string()));
            }
            continue;
        }
        if lower.contains('*') || lower.contains('?') {
            if let Some(ext) = simple_ext_glob(&lower) {
                extensions.push(ext);
            } else if !lower.is_empty() {
                terms.push(Term::Glob(lower));
            }
            continue;
        }
        if lower.contains('/') {
            terms.push(Term::Path(lower));
            continue;
        }
        if !lower.is_empty() {
            terms.push(Term::Substring(lower));
        }
    }
    Parsed {
        terms,
        kind,
        extensions,
    }
}

fn simple_ext_glob(pattern: &str) -> Option<String> {
    let rest = pattern.strip_prefix("*.")?;
    if rest.is_empty() || rest.contains(['*', '?', '.', '/']) {
        return None;
    }
    Some(rest.to_string())
}

fn split_terms(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in input.chars() {
        match ch {
            '"' => quoted = !quoted,
            ch if ch.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    out.push(std::mem::take(&mut current));
                }
            }
            ch => current.push(ch),
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

fn parse_kind(value: &str) -> Kind {
    match value {
        "file" | "files" => Kind::File,
        "dir" | "folder" | "folders" => Kind::Dir,
        _ => Kind::Any,
    }
}

fn parse_sort(value: &str) -> Sort {
    match value {
        "path" => Sort::Path,
        "date" | "modified" => Sort::Date,
        "size" => Sort::Size,
        _ => Sort::Name,
    }
}

fn merge_kind(ui: Kind, query: Option<Kind>) -> Kind {
    match (ui, query) {
        (Kind::Any, Some(kind)) => kind,
        (kind, None) => kind,
        (kind, Some(other)) if kind == other => kind,
        _ => Kind::None,
    }
}

pub(crate) fn glob_match(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let text: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_p: Option<usize> = None;
    let mut star_t = 0usize;
    while ti < text.len() {
        if pi < pattern.len() && (pattern[pi] == '?' || pattern[pi] == text[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < pattern.len() && pattern[pi] == '*' {
            star_p = Some(pi);
            star_t = ti;
            pi += 1;
        } else if let Some(star) = star_p {
            star_t += 1;
            ti = star_t;
            pi = star + 1;
        } else {
            return false;
        }
    }
    while pi < pattern.len() && pattern[pi] == '*' {
        pi += 1;
    }
    pi == pattern.len()
}
