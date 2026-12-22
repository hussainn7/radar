//! The sentence at the top of a recap. It states one fact that follows from
//! the counts. It never says why, never judges, and never says that the user
//! was idle.

/// "New" means little when hardly anything was observed before.
const ENOUGH_HISTORY_MS: u64 = 60_000;

const MB: u64 = 1_000_000;
/// Worth a mention if there is nothing new to report.
const MUCH_DATA: u64 = 100 * MB;

use crate::activity::Bytes;

pub struct Facts {
    pub apps: Vec<AppFacts>,
    pub endpoints: u32,
    pub new_endpoints: u32,
    pub duration_ms: u64,
    pub observed_ms: u64,
    pub observed_before_ms: u64,
    /// More happened than could be kept.
    pub truncated: bool,
}

pub struct AppFacts {
    /// `None` for sockets without a known owner.
    pub name: Option<String>,
    pub new_endpoints: u32,
    pub seen_before: bool,
    pub all_outgoing: bool,
    pub bytes: Bytes,
}

/// The first of these that applies:
///
/// 1. limits of the recording: nothing observed, records lost, too little
///    history to call anything new;
/// 2. no new addresses, with the app that transferred most if that was 100 MB
///    or more in one direction;
/// 3. an app that is not in the history before and has three or more addresses;
/// 4. one of several apps with more than half of at least ten new addresses;
/// 5. how many apps have new addresses, or which one.
pub fn highlight(facts: &Facts) -> String {
    let when = when(facts);
    if facts.observed_ms < 1_000 {
        return "Almost none of this time could be observed, so nothing is known about it.".into();
    }
    if facts.truncated {
        return format!(
            "More connections were observed {when} than Radar keeps, so every count here is a minimum."
        );
    }
    if facts.endpoints == 0 {
        return format!("No connections to remote addresses were observed {when}.");
    }
    let named = |app: &&AppFacts| app.name.is_some();
    if facts.observed_before_ms < ENOUGH_HISTORY_MS {
        let subject = subject(
            facts.apps.iter().filter(named).count(),
            facts.apps.iter().any(|app| app.name.is_none()),
        );
        let verb = if facts.apps.len() == 1 && facts.apps[0].name.is_some() {
            "was"
        } else {
            "were"
        };
        return format!(
            "{subject} {verb} connected to {} {when}. Radar had watched for only {} before, so not everything marked new has to be.",
            count(facts.endpoints, "address"),
            count((facts.observed_before_ms / 1_000) as u32, "second"),
        );
    }

    let contacting: Vec<&AppFacts> = facts.apps.iter().filter(|a| a.new_endpoints > 0).collect();
    if contacting.is_empty() {
        if let Some(transfer) = largest_transfer(&facts.apps) {
            return format!("No new addresses were observed {when}; {transfer}.");
        }
        return format!(
            "No new addresses were observed {when}: each had been observed for the same app before."
        );
    }
    let newcomers = contacting
        .iter()
        .filter(|app| !app.seen_before && app.new_endpoints >= 3);
    if let Some((app, name)) = most(newcomers) {
        return format!(
            "{name}, not seen in the {} observed before, {} {} {when}.",
            span(facts.observed_before_ms),
            verb(app.all_outgoing),
            count(app.new_endpoints, "address")
        );
    }
    if let Some((app, name)) = most(contacting.iter()) {
        let verb = verb(app.all_outgoing);
        if contacting.len() == 1 {
            return format!(
                "{name} {verb} {} {when}.",
                count(app.new_endpoints, "new address")
            );
        }
        if facts.new_endpoints >= 10 && app.new_endpoints * 2 > facts.new_endpoints {
            return format!(
                "{name} {verb} {} of the {} new addresses observed {when}.",
                app.new_endpoints, facts.new_endpoints
            );
        }
    }
    format!(
        "{} {} {} {when}.",
        subject(
            contacting.iter().copied().filter(named).count(),
            contacting.iter().any(|app| app.name.is_none()),
        ),
        verb(contacting.iter().all(|app| app.all_outgoing)),
        count(facts.new_endpoints, "new address")
    )
}

/// What the named app with most bytes in one direction did, if they were many.
fn largest_transfer(apps: &[AppFacts]) -> Option<String> {
    let (name, verb, bytes) = apps
        .iter()
        .filter_map(|app| {
            let name = app.name.as_deref()?;
            Some(if app.bytes.sent > app.bytes.received {
                (name, "sent", app.bytes.sent)
            } else {
                (name, "received", app.bytes.received)
            })
        })
        .reduce(|most, next| if next.2 > most.2 { next } else { most })?;
    let mb = bytes / MB;
    let amount = if mb < 1_000 {
        format!("{mb} MB")
    } else {
        format!("{}.{} GB", mb / 1_000, mb % 1_000 / 100)
    };
    (bytes >= MUCH_DATA).then(|| format!("{name} {verb} {amount}"))
}

/// The named app with most new addresses, the first of equals.
fn most<'a>(apps: impl Iterator<Item = &'a &'a AppFacts>) -> Option<(&'a AppFacts, &'a str)> {
    apps.filter_map(|app| Some((*app, app.name.as_deref()?)))
        .reduce(|best, next| {
            if next.0.new_endpoints > best.0.new_endpoints {
                next
            } else {
                best
            }
        })
}

fn when(facts: &Facts) -> String {
    let total = facts.duration_ms / 1_000;
    if facts.observed_ms < facts.duration_ms {
        let observed = facts.observed_ms / 1_000;
        format!("in the {observed} of {total} seconds that could be observed")
    } else if facts.duration_ms == 60_000 {
        "during this minute".into()
    } else {
        format!("during these {}", count(total as u32, "second"))
    }
}

/// Rounded down, which leaves "not seen in" true.
fn span(ms: u64) -> String {
    let minutes = ms / 60_000;
    if minutes < 120 {
        count(minutes as u32, "minute")
    } else {
        count((minutes / 60) as u32, "hour")
    }
}

/// An incoming connection was not made by the app, so it "contacted" nobody.
fn verb(all_outgoing: bool) -> &'static str {
    if all_outgoing {
        "contacted"
    } else {
        "connected with"
    }
}

fn subject(apps: usize, ownerless: bool) -> String {
    const WORDS: [&str; 10] = [
        "No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    ];
    if apps == 0 {
        return "Sockets without a known owner".into();
    }
    let number = WORDS
        .get(apps)
        .map_or_else(|| apps.to_string(), |word| (*word).into());
    let noun = if apps == 1 { "app" } else { "apps" };
    let rest = if ownerless {
        " and sockets without a known owner"
    } else {
        ""
    };
    format!("{number} {noun}{rest}")
}

fn count(n: u32, noun: &str) -> String {
    let plural = match n {
        1 => "",
        _ if noun.ends_with('s') => "es",
        _ => "s",
    };
    format!("{n} {noun}{plural}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, new_endpoints: u32) -> AppFacts {
        AppFacts {
            name: Some(name.into()),
            new_endpoints,
            seen_before: true,
            all_outgoing: true,
            bytes: Bytes::default(),
        }
    }

    fn facts(apps: Vec<AppFacts>) -> Facts {
        let new = apps.iter().map(|a| a.new_endpoints).sum();
        Facts {
            apps,
            endpoints: new + 5,
            new_endpoints: new,
            duration_ms: 60_000,
            observed_ms: 60_000,
            observed_before_ms: 60_000,
            truncated: false,
        }
    }

    fn check(facts: &Facts, sentence: &str) {
        assert_eq!(highlight(facts), sentence);
    }

    #[test]
    fn counts_apps_and_endpoints() {
        check(
            &facts(vec![app("A", 5), app("B", 4), app("C", 3), app("D", 0)]),
            "Three apps contacted 12 new addresses during this minute.",
        );
        let many = (0..12).map(|n| app(&n.to_string(), 1)).collect();
        check(
            &facts(many),
            "12 apps contacted 12 new addresses during this minute.",
        );
        let mut shared = facts(vec![app("A", 1), app("B", 1)]);
        shared.new_endpoints = 1;
        check(
            &shared,
            "Two apps contacted 1 new address during this minute.",
        );
    }

    #[test]
    fn names_the_app_if_there_is_only_one() {
        check(
            &facts(vec![app("Harbor", 1), app("B", 0)]),
            "Harbor contacted 1 new address during this minute.",
        );
        check(
            &facts(vec![app("Harbor", 2)]),
            "Harbor contacted 2 new addresses during this minute.",
        );
    }

    #[test]
    fn names_the_app_with_most_of_them() {
        check(
            &facts(vec![app("A", 2), app("Harbor", 9), app("C", 1)]),
            "Harbor contacted 9 of the 12 new addresses observed during this minute.",
        );
        check(
            &facts(vec![app("A", 1), app("Harbor", 8)]),
            "Two apps contacted 9 new addresses during this minute.",
        );
    }

    #[test]
    fn names_an_app_that_the_history_does_not_have() {
        let mut fresh = app("fetchctl", 6);
        fresh.seen_before = false;
        let mut facts = facts(vec![app("A", 20), fresh]);
        for (minutes, span) in [(1, "1 minute"), (29, "29 minutes"), (239, "3 hours")] {
            facts.observed_before_ms = minutes * 60_000 + 59_999;
            check(
                &facts,
                &format!(
                    "fetchctl, not seen in the {span} observed before, contacted 6 addresses during this minute."
                ),
            );
        }
    }

    #[test]
    fn does_not_say_contacted_for_incoming_connections() {
        let mut incoming = app("A", 2);
        incoming.all_outgoing = false;
        check(
            &facts(vec![incoming, app("B", 2)]),
            "Two apps connected with 4 new addresses during this minute.",
        );
    }

    #[test]
    fn does_not_call_ownerless_sockets_an_app() {
        let ownerless = |new| AppFacts {
            name: None,
            ..app("", new)
        };
        check(
            &facts(vec![app("A", 2), ownerless(3)]),
            "One app and sockets without a known owner contacted 5 new addresses during this minute.",
        );
        check(
            &facts(vec![ownerless(20), app("A", 0)]),
            "Sockets without a known owner contacted 20 new addresses during this minute.",
        );
    }

    #[test]
    fn says_when_nothing_was_new_or_seen() {
        check(
            &facts(vec![app("A", 0)]),
            "No new addresses were observed during this minute: each had been observed for the same app before.",
        );
        let mut nothing = facts(vec![]);
        nothing.endpoints = 0;
        check(
            &nothing,
            "No connections to remote addresses were observed during this minute.",
        );
    }

    #[test]
    fn mentions_a_large_transfer_only_if_nothing_was_new() {
        let transfer = |name, new, received, sent| AppFacts {
            bytes: Bytes { received, sent },
            ..app(name, new)
        };
        check(
            &facts(vec![
                transfer("A", 0, 140 * MB, 3),
                transfer("Harbor", 0, 5, 512 * MB + 999_999),
            ]),
            "No new addresses were observed during this minute; Harbor sent 512 MB.",
        );
        check(
            &facts(vec![transfer("Harbor", 0, 1_290 * MB, 5)]),
            "No new addresses were observed during this minute; Harbor received 1.2 GB.",
        );
        let little = facts(vec![transfer("Harbor", 0, MUCH_DATA - 1, 0)]);
        assert!(!highlight(&little).contains("received"));
        let new = facts(vec![transfer("Harbor", 1, 900 * MB, 0)]);
        assert!(!highlight(&new).contains("received"));
        let mut ownerless = facts(vec![transfer("", 0, 900 * MB, 0)]);
        ownerless.apps[0].name = None;
        assert!(!highlight(&ownerless).contains("received"));
    }

    #[test]
    fn calls_nothing_new_without_history() {
        let mut short = facts(vec![app("A", 3), app("B", 3)]);
        short.observed_before_ms = 59_999;
        check(
            &short,
            "Two apps were connected to 11 addresses during this minute. Radar had watched for only 59 seconds before, so not everything marked new has to be.",
        );
        short.apps.pop();
        short.endpoints = 1;
        check(
            &short,
            "One app was connected to 1 address during this minute. Radar had watched for only 59 seconds before, so not everything marked new has to be.",
        );
    }

    #[test]
    fn says_what_was_not_observed() {
        let mut partial = facts(vec![app("A", 3), app("B", 3)]);
        partial.observed_ms = 41_900;
        check(
            &partial,
            "Two apps contacted 6 new addresses in the 41 of 60 seconds that could be observed.",
        );
        partial.truncated = true;
        assert!(highlight(&partial).ends_with("every count here is a minimum."));
        partial.observed_ms = 0;
        assert!(highlight(&partial).starts_with("Almost none"));
        let mut short = facts(vec![app("A", 1)]);
        (short.duration_ms, short.observed_ms) = (10_000, 10_000);
        check(&short, "A contacted 1 new address during these 10 seconds.");
    }
}
