//! Who opened a connection, as far as the sample shows it.

use radar_protocol::{Direction, Observation, SocketState, Transport};
use std::collections::HashMap;
use std::net::IpAddr;

use crate::apps::{LAUNCHD, app_for};

/// First port macOS gives to a socket that did not ask for one.
const EPHEMERAL: u16 = 49_152;
/// Ports below this belong to services by convention.
const PRIVILEGED: u16 = 1_024;

struct Listener {
    /// `None` accepts on every address.
    ip: Option<IpAddr>,
    pid: Option<u32>,
    app_id: String,
}

/// The TCP ports listened on in one sample.
pub struct Listeners {
    by_port: HashMap<u16, Vec<Listener>>,
}

impl Listeners {
    pub fn of(observations: &[&Observation]) -> Self {
        let mut by_port: HashMap<u16, Vec<Listener>> = HashMap::new();
        for o in observations {
            if o.state == Some(SocketState::Listen)
                && let Some(port) = o.local.port
            {
                by_port.entry(port).or_default().push(Listener {
                    ip: o.local.ip.filter(|ip| !ip.is_unspecified()),
                    pid: o.process.as_ref().map(|p| p.pid),
                    app_id: app_for(o.process.as_ref()).id,
                });
            }
        }
        Self { by_port }
    }

    /// - Incoming: the local address and port were being listened on by the
    ///   same process, by another process of the same app (a server that forks
    ///   a helper per connection), or by `launchd` on behalf of a service.
    /// - Outgoing: nobody was listening there, and the ports look like a client
    ///   talking to a service. For UDP and QUIC, which have no listening state,
    ///   only a service port below 1024 on the far side is taken as evidence.
    /// - Unknown: everything else.
    pub fn direction(&self, o: &Observation, app_id: &str) -> Direction {
        let (Some(local), Some(remote)) = (o.local.port, o.remote.port) else {
            return Direction::Unknown;
        };
        let client = local >= EPHEMERAL && remote < PRIVILEGED;
        if o.transport != Transport::Tcp {
            return if client && o.transport != Transport::Other {
                Direction::Outgoing
            } else {
                Direction::Unknown
            };
        }
        let ip = o.local.ip.map(|ip| ip.to_canonical());
        let mut heard = false;
        for listener in self.by_port.get(&local).into_iter().flatten() {
            if listener
                .ip
                .is_some_and(|own| Some(own.to_canonical()) != ip)
            {
                continue;
            }
            heard = true;
            let pid = o.process.as_ref().map(|p| p.pid);
            let same = listener.pid.is_some()
                && (listener.pid == pid
                    || listener.app_id == app_id
                    || listener.pid == Some(LAUNCHD));
            if same {
                return Direction::Incoming;
            }
        }
        let service = local >= PRIVILEGED && remote < PRIVILEGED;
        let to_service = local >= EPHEMERAL && remote < EPHEMERAL;
        if !heard && (service || to_service) {
            Direction::Outgoing
        } else {
            Direction::Unknown
        }
    }

    /// Looks again at a connection of unknown direction, whose listener may
    /// have been missing from an incomplete sample.
    pub fn incoming(&self, o: &Observation) -> Option<Direction> {
        let port = o.local.port?;
        if !self.by_port.contains_key(&port) {
            return None;
        }
        let direction = self.direction(o, &app_for(o.process.as_ref()).id);
        (direction == Direction::Incoming).then_some(direction)
    }
}
