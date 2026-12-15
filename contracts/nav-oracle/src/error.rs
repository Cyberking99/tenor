use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    AssetNotConfigured = 3,
    InvalidPrice = 4,
    InvalidTimestamp = 5,
    InvalidConfig = 6,
    NavJumpTooLarge = 7,
    MathOverflow = 8,
    NoExternalPrice = 9,
}
