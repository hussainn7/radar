//! Just enough of a calendar to name files and build dates. UTC only.

use radar_protocol::Millis;
use std::fmt;
use std::str::FromStr;

pub const DAY_MS: Millis = 24 * 60 * 60 * 1000;

/// Days since 1970-01-01, printed as `2026-12-22`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Day(u64);

impl Day {
    pub fn of(time: Millis) -> Self {
        Self(time / DAY_MS)
    }

    /// First millisecond of the next day.
    pub fn end(self) -> Millis {
        (self.0 + 1).saturating_mul(DAY_MS)
    }
}

impl fmt::Display for Day {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Civil-from-days by Howard Hinnant, for dates after 1970.
        let days = self.0 + 719_468;
        let era = days / 146_097;
        let day_of_era = days % 146_097;
        let year_of_era =
            (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let shifted = (5 * day_of_year + 2) / 153;
        let day = day_of_year - (153 * shifted + 2) / 5 + 1;
        let month = if shifted < 10 {
            shifted + 3
        } else {
            shifted - 9
        };
        let year = year_of_era + era * 400 + u64::from(month <= 2);
        write!(f, "{year:04}-{month:02}-{day:02}")
    }
}

impl FromStr for Day {
    type Err = ();

    fn from_str(text: &str) -> Result<Self, ()> {
        let mut parts = text.splitn(3, '-').map(|part| part.parse::<u64>().ok());
        let (Some(Some(year)), Some(Some(month)), Some(Some(day))) =
            (parts.next(), parts.next(), parts.next())
        else {
            return Err(());
        };
        if !(1970..=9999).contains(&year) || !(1..=12).contains(&month) || day == 0 {
            return Err(());
        }
        let year = year - u64::from(month <= 2);
        let shifted = (month + 9) % 12;
        let day_of_year = (153 * shifted + 2) / 5 + day - 1;
        let year_of_era = year % 400;
        let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
        let result = Self(
            (year / 400 * 146_097 + day_of_era)
                .checked_sub(719_468)
                .ok_or(())?,
        );
        // Rejects days a month does not have, and other spellings.
        (result.to_string() == text).then_some(result).ok_or(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_survive_a_round_trip() {
        for (time, text) in [
            (0, "1970-01-01"),
            (951_782_400_000, "2000-02-29"),
            (1_767_225_599_999, "2025-12-31"),
            (1_767_225_600_000, "2026-01-01"),
        ] {
            assert_eq!(Day::of(time).to_string(), text);
            assert_eq!(text.parse(), Ok(Day::of(time)));
        }
        for number in (0..80_000).step_by(17) {
            assert_eq!(Day(number).to_string().parse(), Ok(Day(number)));
        }
        for wrong in ["", "2026-02-30", "2026-1-01", "x-y-z", "2026-13-01"] {
            assert_eq!(wrong.parse::<Day>(), Err(()), "{wrong}");
        }
    }
}
