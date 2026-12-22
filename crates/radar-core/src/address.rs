use radar_protocol::AddressScope;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Sorts an address by what can be said about it without any lookup.
pub fn classify(ip: IpAddr) -> AddressScope {
    match routed(ip) {
        IpAddr::V4(v4) => classify_v4(v4),
        IpAddr::V6(v6) => classify_v6(v6),
    }
}

/// The address that decides where traffic goes: the IPv4 address inside a
/// mapped (`::ffff:0:0/96`) or NAT64 (`64:ff9b::/96`) one, otherwise `ip`.
pub fn routed(ip: IpAddr) -> IpAddr {
    if let IpAddr::V6(v6) = ip
        && let [0x64, 0xff9b, 0, 0, 0, 0, high, low] = v6.segments()
    {
        return Ipv4Addr::from((u32::from(high) << 16) | u32::from(low)).into();
    }
    ip.to_canonical()
}

fn classify_v4(ip: Ipv4Addr) -> AddressScope {
    let [a, b, c, d] = ip.octets();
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
        // Two anycast services in this block are reachable.
        || ((a, b, c) == (192, 0, 0) && d != 9 && d != 10)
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
    } else if head & 0xe000 == 0x2000 && !is_documentation(ip) && !is_protocol_internal(ip) {
        AddressScope::Public
    } else {
        AddressScope::Reserved
    }
}

fn is_documentation(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    (s[0] == 0x2001 && s[1] == 0xdb8) || (s[0] == 0x3fff && s[1] < 0x1000)
}

/// 2001::/23 is set aside for protocols and not reachable, except for these
/// parts of it (IANA IPv6 Special-Purpose Address Registry).
fn is_protocol_internal(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    let reachable = match s[1] {
        // Teredo, which stands for a host behind a tunnel, and AMT.
        0 | 3 => true,
        // Three anycast services.
        1 => s[2..7] == [0; 5] && (1..=3).contains(&s[7]),
        // AS112.
        4 => s[2] == 0x112,
        // ORCHIDv2 and drone identifiers.
        0x20..=0x3f => true,
        _ => false,
    };
    s[0] == 0x2001 && s[1] < 0x200 && !reachable
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_fall_into_their_ranges() {
        use AddressScope::*;
        for (text, scope) in [
            ("8.8.8.8", Public),
            ("0.0.0.0", Unknown),
            ("0.1.2.3", Reserved),
            ("10.1.2.3", Private),
            ("100.63.255.255", Public),
            ("100.64.0.1", Private),
            ("100.128.0.1", Public),
            ("127.8.8.8", Loopback),
            ("169.254.1.1", LinkLocal),
            ("172.16.0.1", Private),
            ("172.32.0.1", Public),
            ("192.0.0.1", Reserved),
            ("192.0.0.9", Public),
            ("192.0.2.1", Reserved),
            ("198.18.0.1", Reserved),
            ("198.51.100.1", Reserved),
            ("203.0.113.1", Reserved),
            ("224.0.0.251", Multicast),
            ("240.0.0.1", Reserved),
            ("255.255.255.255", Multicast),
            ("::", Unknown),
            ("::1", Loopback),
            ("::ffff:10.0.0.1", Private),
            ("::ffff:8.8.8.8", Public),
            ("64:ff9b::808:808", Public),
            ("64:ff9b::a00:1", Private),
            ("2606:4700::1111", Public),
            ("2001:0:1::1", Public),
            ("2001:1::3", Public),
            ("2001:1::4", Reserved),
            ("2001:2::1", Reserved),
            ("2001:4:112::1", Public),
            ("2001:4:113::1", Reserved),
            ("2001:3f::1", Public),
            ("2001:40::1", Reserved),
            ("2001:1ff::1", Reserved),
            ("2001:200::1", Public),
            ("2001:db8::1", Reserved),
            ("3fff:1::1", Reserved),
            ("fd00::1", Private),
            ("fe80::1", LinkLocal),
            ("ff02::fb", Multicast),
            ("4000::1", Reserved),
        ] {
            assert_eq!(classify(text.parse().unwrap()), scope, "{text}");
        }
    }
}
