use radar_protocol::AddressScope;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Sorts an address by what can be said about it without any lookup.
pub fn classify(ip: IpAddr) -> AddressScope {
    match ip {
        IpAddr::V4(v4) => classify_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => classify_v4(v4),
            None => classify_v6(v6),
        },
    }
}

fn classify_v4(ip: Ipv4Addr) -> AddressScope {
    let [a, b, c, _] = ip.octets();
    if ip.is_unspecified() {
        AddressScope::Unknown
    } else if ip.is_loopback() {
        AddressScope::Loopback
    } else if ip.is_link_local() {
        AddressScope::LinkLocal
    } else if ip.is_private() || (a == 100 && (64..128).contains(&b)) {
        // 100.64/10 is carrier-grade NAT, also used by private overlays.
        AddressScope::Private
    } else if ip.is_multicast() || ip.is_broadcast() {
        AddressScope::Multicast
    } else if ip.is_documentation()
        || a == 0
        || a >= 240
        || (a, b, c) == (192, 0, 0)
        || (a == 198 && (b == 18 || b == 19))
    {
        AddressScope::Reserved
    } else {
        AddressScope::Public
    }
}

fn classify_v6(ip: Ipv6Addr) -> AddressScope {
    let head = ip.segments()[0];
    if ip.is_unspecified() {
        AddressScope::Unknown
    } else if ip.is_loopback() {
        AddressScope::Loopback
    } else if ip.is_multicast() {
        AddressScope::Multicast
    } else if head & 0xffc0 == 0xfe80 {
        AddressScope::LinkLocal
    } else if head & 0xfe00 == 0xfc00 {
        AddressScope::Private
    } else if head & 0xe000 == 0x2000 && !is_documentation(ip) {
        AddressScope::Public
    } else {
        AddressScope::Reserved
    }
}

fn is_documentation(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    (s[0] == 0x2001 && s[1] == 0xdb8) || (s[0] == 0x3fff && s[1] < 0x1000)
}
