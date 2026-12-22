//! Address classes from the IANA IPv4 and IPv6 special-purpose registries
//! (read 2026-12-22). "Globally reachable: True" is `Public`, since only that
//! can have a place. Rows for which IANA gives no answer (6to4, Teredo, the
//! deprecated blocks) are left out.

use radar_core::classify;
use radar_protocol::AddressScope::{
    self, LinkLocal, Loopback, Multicast, Private, Public, Reserved, Unknown,
};
use std::net::IpAddr;

fn check(table: &[(&str, AddressScope)]) {
    let wrong: Vec<String> = table
        .iter()
        .filter_map(|&(ip, expected)| {
            let actual = classify(ip.parse::<IpAddr>().expect("a literal address"));
            (actual != expected).then(|| format!("{ip}: expected {expected:?}, got {actual:?}"))
        })
        .collect();
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

#[test]
fn ipv4_blocks_from_first_to_last_address() {
    check(&[
        ("0.0.0.0", Unknown),
        ("0.0.0.1", Reserved),
        ("0.255.255.255", Reserved),
        ("1.0.0.0", Public),
        ("9.255.255.255", Public),
        ("10.0.0.0", Private),
        ("10.255.255.255", Private),
        ("11.0.0.0", Public),
        ("100.63.255.255", Public),
        ("100.64.0.0", Private),
        ("100.127.255.255", Private),
        ("100.128.0.0", Public),
        ("126.255.255.255", Public),
        ("127.0.0.0", Loopback),
        ("127.0.0.1", Loopback),
        ("127.255.255.255", Loopback),
        ("128.0.0.0", Public),
        ("169.253.255.255", Public),
        ("169.254.0.0", LinkLocal),
        ("169.254.255.255", LinkLocal),
        ("169.255.0.0", Public),
        ("172.15.255.255", Public),
        ("172.16.0.0", Private),
        ("172.31.255.255", Private),
        ("172.32.0.0", Public),
        ("192.0.0.0", Reserved),
        ("192.0.0.8", Reserved),
        ("192.0.0.170", Reserved),
        ("192.0.0.255", Reserved),
        ("192.0.1.0", Public),
        ("192.0.2.0", Reserved),
        ("192.0.2.255", Reserved),
        ("192.0.3.0", Public),
        ("192.31.196.1", Public),
        ("192.52.193.1", Public),
        ("192.167.255.255", Public),
        ("192.168.0.0", Private),
        ("192.168.255.255", Private),
        ("192.169.0.0", Public),
        ("192.175.48.1", Public),
        ("198.17.255.255", Public),
        ("198.18.0.0", Reserved),
        ("198.19.255.255", Reserved),
        ("198.20.0.0", Public),
        ("198.51.99.255", Public),
        ("198.51.100.0", Reserved),
        ("198.51.100.255", Reserved),
        ("198.51.101.0", Public),
        ("203.0.112.255", Public),
        ("203.0.113.0", Reserved),
        ("203.0.113.255", Reserved),
        ("203.0.114.0", Public),
        ("223.255.255.255", Public),
        ("224.0.0.0", Multicast),
        ("224.0.0.251", Multicast),
        ("239.255.255.255", Multicast),
        ("240.0.0.0", Reserved),
        ("255.255.255.254", Reserved),
    ]);
}

#[test]
fn ipv6_blocks_from_first_to_last_address() {
    check(&[
        ("::", Unknown),
        ("::1", Loopback),
        ("64:ff9b:1::1", Reserved),
        ("100::1", Reserved),
        ("100:0:0:1::1", Reserved),
        ("2000::1", Public),
        ("2001:200::1", Public),
        ("2001:db7:ffff:ffff:ffff:ffff:ffff:ffff", Public),
        ("2001:db8::", Reserved),
        ("2001:db8:ffff:ffff:ffff:ffff:ffff:ffff", Reserved),
        ("2001:db9::1", Public),
        ("2620:4f:8000::1", Public),
        ("3fff::1", Reserved),
        ("3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff", Reserved),
        ("3fff:1000::1", Public),
        ("5f00::1", Reserved),
        ("fc00::", Private),
        ("fd12:3456:789a::1", Private),
        ("fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", Private),
        ("fe80::", LinkLocal),
        ("fe80::1", LinkLocal),
        ("febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff", LinkLocal),
        ("ff00::", Multicast),
        ("ff02::fb", Multicast),
        ("ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", Multicast),
    ]);
}

#[test]
fn mapped_ipv4_has_the_class_of_the_ipv4_address() {
    check(&[
        ("::ffff:0.0.0.0", Unknown),
        ("::ffff:10.1.2.3", Private),
        ("::ffff:100.64.0.1", Private),
        ("::ffff:127.0.0.1", Loopback),
        ("::ffff:169.254.1.1", LinkLocal),
        ("::ffff:192.0.2.1", Reserved),
        ("::ffff:192.175.48.1", Public),
        ("::ffff:224.0.0.251", Multicast),
    ]);
}

/// On an IPv6-only network with NAT64 every IPv4 service has an address in
/// 64:ff9b::/96, so this decides whether such a network shows any of them.
#[test]
fn nat64_addresses_are_globally_reachable() {
    check(&[
        ("64:ff9b::192.175.48.1", Public),
        ("64:ff9b:0:1::1", Reserved),
    ]);
}

/// 2001::/23 is for protocol assignments: not reachable unless a more specific
/// entry says so.
#[test]
fn ietf_protocol_assignments_follow_the_specific_entry() {
    check(&[
        ("192.0.0.9", Public),
        ("192.0.0.10", Public),
        ("2001:1::", Reserved),
        ("2001:1::1", Public),
        ("2001:1::2", Public),
        ("2001:1::3", Public),
        ("2001:2::1", Reserved),
        ("2001:3::1", Public),
        ("2001:4:112::1", Public),
        ("2001:5::1", Reserved),
        ("2001:20::1", Public),
        ("2001:30::1", Public),
        ("2001:1ff::1", Reserved),
    ]);
}

/// The registry does not say which of Radar's classes fits, only that it is
/// not a remote host with a place.
#[test]
fn limited_broadcast_is_not_public() {
    let ip = IpAddr::from([255, 255, 255, 255]);
    assert_ne!(classify(ip), Public);
}
