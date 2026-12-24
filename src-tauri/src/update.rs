//! Updates: fetches an installer from this project's GitHub releases and runs it only if it carries our signature.
use crate::sys;
use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// The matching private key is kept by the app's owner. Nobody else can make an update that this app accepts.
const PUBLIC_KEY: &str = "a9a4e14d75919edaa2729878c717d1fdf0d2bd1811bcc236e537f394314bff54";
const RELEASES: &str = "https://github.com/pramodwickramanayaka/IGI-1072/releases/download";
const LIMIT: u64 = 60 << 20;

fn parts(v: &str) -> Option<[u32; 3]> {
    let mut it = v.split('.').map(|p| if p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()) { p.parse().ok() } else { None });
    let out = [it.next()??, it.next()??, it.next()??];
    it.next().is_none().then_some(out)
}

pub fn newer(v: &str, than: &str) -> bool {
    matches!((parts(v), parts(than)), (Some(a), Some(b)) if a > b)
}

fn bytes<const N: usize>(hex: &str) -> Option<[u8; N]> {
    let h = hex.trim();
    if h.len() != N * 2 || !h.is_ascii() {
        return None;
    }
    let mut out = [0; N];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&h[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// The signature covers the version as well, so an old release can't be passed off as a new one.
fn genuine(key: &str, version: &str, file: &[u8], sig: &str) -> bool {
    let hash: String = Sha256::digest(file).iter().map(|b| format!("{b:02x}")).collect();
    let (Some(key), Some(sig)) = (bytes::<32>(key), bytes::<64>(sig)) else { return false };
    VerifyingKey::from_bytes(&key)
        .and_then(|k| k.verify_strict(format!("IGI-1072 {version} {hash}").as_bytes(), &Signature::from_bytes(&sig)))
        .is_ok()
}

fn folder() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("VYROX").join("IGI-1072").join("update")
}

fn files(version: &str) -> (PathBuf, PathBuf) {
    let exe = folder().join(format!("IGI-1072-Setup-{version}.exe"));
    let sig = exe.with_extension("exe.sig");
    (exe, sig)
}

fn check(version: &str, exe: &Path, sig: &Path) -> bool {
    std::fs::metadata(exe).is_ok_and(|m| m.len() <= LIMIT)
        && matches!((std::fs::read(exe), std::fs::read_to_string(sig)), (Ok(f), Ok(s)) if genuine(PUBLIC_KEY, version, &f, &s))
}

/// Downloads and checks one version. Anything that fails the check is deleted.
pub fn get(version: &str) -> Result<(), String> {
    if !newer(version, env!("CARGO_PKG_VERSION")) {
        return Err("it is not a newer version".into());
    }
    let (exe, sig) = files(version);
    if check(version, &exe, &sig) {
        return Ok(());
    }
    clear();
    std::fs::create_dir_all(folder()).map_err(|e| e.to_string())?;
    let base = format!("{RELEASES}/v{version}/IGI-1072-Setup-{version}.exe");
    sys::download(&format!("{base}.sig"), &sig)?;
    sys::download(&base, &exe)?;
    if check(version, &exe, &sig) {
        Ok(())
    } else {
        clear();
        Err("the download failed its safety check".into())
    }
}

/// Starts the installer quietly. It closes this app, replaces it and opens it again.
pub fn run(version: &str, hidden: bool) -> Result<(), String> {
    let (exe, sig) = files(version);
    if !newer(version, env!("CARGO_PKG_VERSION")) || !check(version, &exe, &sig) {
        return Err("The update is no longer there. Check again in Settings.".into());
    }
    let mut c = std::process::Command::new(&exe);
    c.args(["/S", "/UPDATE"]);
    if hidden {
        c.arg("/HIDDEN");
    }
    c.spawn().map(|_| ()).map_err(|e| format!("The update could not start: {e}"))
}

pub fn clear() {
    let _ = std::fs::remove_dir_all(folder());
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn versions() {
        assert!(newer("1.1.1", "1.1.0") && newer("1.10.0", "1.9.9") && newer("2.0.0", "1.99.99"));
        assert!(!newer("1.1.0", "1.1.0") && !newer("1.0.9", "1.1.0"));
        for bad in ["", "1.2", "1.2.3.4", "1.2.x", "../../1", "1.2.3/..", "999999.0.0", "+1.2.3"] {
            assert!(!newer(bad, "0.0.1"), "{bad}");
        }
    }

    #[test]
    fn only_our_signature_counts() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let public = hex(key.verifying_key().as_bytes());
        let file = b"installer";
        let sign = |k: &SigningKey, v: &str, f: &[u8]| hex(&k.sign(format!("IGI-1072 {v} {}", hex(&Sha256::digest(f))).as_bytes()).to_bytes());
        let good = sign(&key, "1.2.0", file);
        assert!(genuine(&public, "1.2.0", file, &good));
        assert!(genuine(&public, "1.2.0", file, &format!("{good}\r\n")));
        assert!(!genuine(&public, "1.2.0", b"changed", &good), "changed file");
        assert!(!genuine(&public, "1.3.0", file, &good), "old file under a new version");
        assert!(!genuine(&public, "1.2.0", file, &sign(&SigningKey::from_bytes(&[8; 32]), "1.2.0", file)), "someone else's key");
        assert!(!genuine(&public, "1.2.0", file, "") && !genuine(&public, "1.2.0", file, "zz") && !genuine(&public, "1.2.0", file, &"é".repeat(64)));
    }

    #[test]
    fn the_built_in_key_is_readable() {
        assert!(VerifyingKey::from_bytes(&bytes::<32>(PUBLIC_KEY).unwrap()).is_ok());
    }
}
