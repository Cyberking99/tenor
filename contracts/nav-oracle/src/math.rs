use soroban_sdk::{Env, Vec};

use crate::error::OracleError;

pub const BPS_DENOM: i128 = 10_000;
pub const SECS_PER_YEAR: i128 = 31_536_000; // 365 * 86_400

/// Computes smoothly accrued NAV from `base_nav`, `apr_bps`, and `elapsed` seconds,
/// capping `elapsed` at `max_age_secs` so accrual can never run away on an abandoned feed.
pub fn compute_accrued_nav(
    base_nav: i128,
    apr_bps: u32,
    elapsed_secs: u64,
    max_age_secs: u64,
) -> Result<i128, OracleError> {
    if base_nav <= 0 {
        return Err(OracleError::InvalidPrice);
    }
    let capped_elapsed = elapsed_secs.min(max_age_secs) as i128;
    if apr_bps == 0 || capped_elapsed == 0 {
        return Ok(base_nav);
    }
    let numerator = base_nav
        .checked_mul(apr_bps as i128)
        .and_then(|v| v.checked_mul(capped_elapsed))
        .ok_or(OracleError::MathOverflow)?;
    let denom = BPS_DENOM
        .checked_mul(SECS_PER_YEAR)
        .ok_or(OracleError::MathOverflow)?;
    let interest = numerator / denom;
    base_nav
        .checked_add(interest)
        .ok_or(OracleError::MathOverflow)
}

/// Scales an `i128` price from `from_decimals` to `to_decimals` safely.
pub fn scale_price(price: i128, from_decimals: u32, to_decimals: u32) -> Result<i128, OracleError> {
    if price <= 0 {
        return Err(OracleError::InvalidPrice);
    }
    if from_decimals == to_decimals {
        return Ok(price);
    }
    if to_decimals > from_decimals {
        let diff = to_decimals - from_decimals;
        if diff > 30 {
            return Err(OracleError::MathOverflow);
        }
        let factor = 10_i128.checked_pow(diff).ok_or(OracleError::MathOverflow)?;
        price.checked_mul(factor).ok_or(OracleError::MathOverflow)
    } else {
        let diff = from_decimals - to_decimals;
        if diff > 30 {
            return Err(OracleError::InvalidPrice);
        }
        let factor = 10_i128.checked_pow(diff).ok_or(OracleError::MathOverflow)?;
        let scaled = price / factor;
        if scaled <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        Ok(scaled)
    }
}

/// Computes `|a - b| / reference` in basis points (rounded up to be conservative for risk checks).
pub fn deviation_bps(value: i128, reference: i128) -> Result<u32, OracleError> {
    if value <= 0 || reference <= 0 {
        return Err(OracleError::InvalidPrice);
    }
    let diff = if value >= reference {
        value - reference
    } else {
        reference - value
    };
    if diff == 0 {
        return Ok(0);
    }
    let scaled = diff
        .checked_mul(BPS_DENOM)
        .ok_or(OracleError::MathOverflow)?;
    // Ceiling division so even a 1-wei breach over threshold is detected conservatively.
    let bps = scaled
        .checked_add(reference - 1)
        .ok_or(OracleError::MathOverflow)?
        / reference;
    if bps > u32::MAX as i128 {
        Ok(u32::MAX)
    } else {
        Ok(bps as u32)
    }
}

/// Computes the exact median of a non-empty Soroban `Vec<i128>`.
/// Uses in-place insertion sort (optimal for small oracle lists of 1–10 feeds).
pub fn median_i128(env: &Env, values: &Vec<i128>) -> Option<i128> {
    let n = values.len();
    if n == 0 {
        return None;
    }
    let mut sorted = Vec::new(env);
    for i in 0..n {
        let v = values.get(i).unwrap();
        sorted.push_back(v);
    }
    // Insertion sort
    for i in 1..n {
        let key = sorted.get(i).unwrap();
        let mut j = i;
        while j > 0 {
            let prev = sorted.get(j - 1).unwrap();
            if prev > key {
                sorted.set(j, prev);
                j -= 1;
            } else {
                break;
            }
        }
        sorted.set(j, key);
    }
    if n % 2 == 1 {
        sorted.get(n / 2)
    } else {
        let lo = sorted.get(n / 2 - 1).unwrap();
        let hi = sorted.get(n / 2).unwrap();
        // Overflow-safe average: lo + (hi - lo) / 2
        Some(lo + (hi - lo) / 2)
    }
}
