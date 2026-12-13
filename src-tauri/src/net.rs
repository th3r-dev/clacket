//! The app's single network egress policy. Clacket makes exactly two kinds of request — license
//! activation (pay.th33raphat.dev) and the on-click update check (api.github.com) — and both build
//! their HTTP agent here, so there is one TLS configuration to audit. See README "Privacy" and
//! scripts/check-no-network.sh.
//!
//! The TLS handshake offers **X25519MLKEM768**: a hybrid of ML-KEM-768 (FIPS 203, post-quantum) and
//! classical X25519. It is the *preferred* key-exchange group, so against a server that supports it
//! (Cloudflare's edge, which fronts pay.th33raphat.dev, does) the shared secret is safe against a
//! "harvest now, decrypt later" quantum adversary; classical X25519 stays in the list as a fallback
//! so a server without ML-KEM still connects. This is transport-layer PQ done with audited crates
//! (rustls + aws-lc-rs): no hand-rolled KEM, and nothing about what you type is ever sent regardless.
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// The shared rustls client config, built once. Uses the aws-lc-rs provider, whose default
/// `kx_groups` lead with X25519MLKEM768 because rustls' `prefer-post-quantum` feature is on by
/// default. Roots are webpki's bundled set (no OS cert store), matching ureq's own default.
fn tls_config() -> Arc<rustls::ClientConfig> {
    static CFG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    CFG.get_or_init(|| {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let cfg = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .expect("rustls default protocol versions are valid")
            .with_root_certificates(roots)
            .with_no_client_auth();
        Arc::new(cfg)
    })
    .clone()
}

/// A blocking ureq agent with the post-quantum TLS config above and the given timeout. The only
/// place in the app that builds an agent, so every request inherits the one TLS policy.
pub fn agent(timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(timeout)
        .tls_config(tls_config())
        .build()
}

#[cfg(test)]
mod tests {
    /// The whole point of this module: the handshake must OFFER X25519MLKEM768 and PREFER it (first
    /// in the list), with classical X25519 kept as a fallback. This fails if the rustls
    /// `prefer-post-quantum` default feature ever gets turned off in the dependency tree.
    #[test]
    fn offers_and_prefers_x25519mlkem768() {
        use rustls::crypto::aws_lc_rs::kx_group;
        let names: Vec<_> = rustls::crypto::aws_lc_rs::default_provider()
            .kx_groups
            .iter()
            .map(|g| g.name())
            .collect();
        assert_eq!(
            names.first().copied(),
            Some(kx_group::X25519MLKEM768.name()),
            "X25519MLKEM768 must be the preferred (first) group; is prefer-post-quantum on? got {names:?}"
        );
        assert!(
            names.contains(&kx_group::X25519.name()),
            "classical X25519 must remain as a fallback; got {names:?}"
        );
    }
}
