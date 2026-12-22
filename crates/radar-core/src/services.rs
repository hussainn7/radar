//! Plain names for background services of macOS, whose own names say little to
//! someone who is not technical.
//!
//! The meaning of each comes from its man page or, where it has none, from the
//! framework it is part of and the entitlements Apple signed it with. A service
//! whose purpose neither tells is left out and keeps its technical name.

/// Name of the executable or bundle, and the plain name. Sorted by the first.
#[rustfmt::skip]
const SERVICES: &[(&str, &str)] = &[
    ("AMPDeviceDiscoveryAgent", "iPhone and iPod discovery"),
    ("AMPDevicesAgent", "iPhone and iPod syncing"),
    ("AMPLibraryAgent", "Music and TV library"),
    ("AddressBookSourceSync", "Contacts server sync"),
    ("AirPlayXPCHelper", "AirPlay connections"),
    ("AssetCache", "Content caching"),
    ("AssetCacheLocatorService", "Content cache search"),
    ("CloudKeychainProxy", "iCloud Keychain sync"),
    ("CommCenter", "Phone calls on Mac"),
    ("ControlCenter", "Control Center"),
    ("IMTransferAgent", "Messages attachments"),
    ("InternetSharing", "Internet sharing"),
    ("NotificationCenter", "Notification Center"),
    ("PasswordBreachAgent", "Leaked password check"),
    ("SafariBookmarksSyncAgent", "Safari bookmarks sync"),
    ("ScreenTimeAgent", "Screen Time service"),
    ("SubmitDiagInfo", "Diagnostic reports to Apple"),
    ("UserEventAgent", "System event handling"),
    ("accountsd", "Internet accounts"),
    ("adprivacyd", "Ad privacy settings"),
    ("airportd", "Wi-Fi connection"),
    ("akd", "Apple Account"),
    ("amsaccountsd", "App Store account"),
    ("amsengagementd", "App Store offers"),
    ("analyticsd", "Usage and diagnostics data"),
    ("appstoreagent", "App Store helper"),
    ("appstored", "App Store service"),
    ("apsd", "Push notifications"),
    ("assistantd", "Siri assistant"),
    ("avconferenced", "FaceTime audio and video"),
    ("backupd", "Time Machine backups"),
    ("betaenrollmentd", "Beta update enrollment"),
    ("biomesyncd", "Sync between your devices"),
    ("bird", "iCloud Drive"),
    ("bluetoothd", "Bluetooth connections"),
    ("bootpd", "Address assignment (DHCP)"),
    ("calaccessd", "Calendar data"),
    ("callservicesd", "Call handling"),
    ("captiveagent", "Wi-Fi login pages"),
    ("cloudconfigurationd", "Device enrollment"),
    ("cloudd", "iCloud sync"),
    ("cloudphotod", "iCloud Photos"),
    ("com.apple.Safari.SafeBrowsing.Service", "Safari Safe Browsing"),
    ("com.apple.Virtualization.VirtualMachine", "Virtual machine"),
    ("com.apple.WebKit.Networking", "Web content in apps"),
    ("com.apple.geod", "Maps data"),
    ("com.apple.iCloudHelper", "iCloud sign-in"),
    ("configd", "System configuration"),
    ("contactsd", "Contacts data"),
    ("coredatad", "App data sync"),
    ("countryd", "Country detection"),
    ("cupsd", "Printing service"),
    ("dataaccessd", "Calendar sync"),
    ("dhcp6d", "Address assignment (DHCPv6)"),
    ("dmd", "Device management"),
    ("familycircled", "Family Sharing"),
    ("fileproviderd", "Cloud storage in Finder"),
    ("findmydeviced", "Find My Mac"),
    ("findmylocateagent", "Find My locations"),
    ("gamed", "Game Center service"),
    ("helpd", "Help content"),
    ("homed", "Home accessories"),
    ("homeenergyd", "Home energy data"),
    ("icloudmailagent", "iCloud Mail"),
    ("identityservicesd", "iMessage and FaceTime"),
    ("imagent", "Messages service"),
    ("itunescloudd", "Music cloud library"),
    ("kernel_task", "macOS kernel"),
    ("launchd", "System service launcher"),
    ("locationd", "Location services"),
    ("mDNSResponder", "Name lookup (DNS)"),
    ("mDNSResponderHelper", "Name lookup helper"),
    ("maild", "Mail service"),
    ("mapspushd", "Maps background tasks"),
    ("mdmclient", "Mobile device management"),
    ("mediasharingd", "Media sharing"),
    ("mobileactivationd", "Device activation"),
    ("mobileassetd", "System content downloads"),
    ("mstreamd", "Shared photo albums"),
    ("navd", "Travel time alerts"),
    ("neagent", "VPN and filter extensions"),
    ("nearbyd", "Nearby device detection"),
    ("nehelper", "VPN and filter settings"),
    ("nesessionmanager", "VPN and filter connections"),
    ("netbiosd", "Windows network names"),
    ("networkserviceproxy", "iCloud Private Relay"),
    ("newsd", "News service"),
    ("nfsd", "File sharing (NFS)"),
    ("nsurlsessiond", "Background downloads"),
    ("ocspd", "Certificate status checks"),
    ("opendirectoryd", "User account directory"),
    ("parsec-fbf", "Siri search analytics"),
    ("parsecd", "Siri suggestions"),
    ("passd", "Apple Pay and Wallet"),
    ("photoanalysisd", "Photo analysis"),
    ("photolibraryd", "Photo library"),
    ("privatecloudcomputed", "Private Cloud Compute"),
    ("promotedcontentd", "Apple advertising"),
    ("racoon", "VPN key exchange"),
    ("rapportd", "Nearby Apple devices"),
    ("remindd", "Reminders sync"),
    ("remotemanagementd", "Remote management"),
    ("remotepairingd", "Remote device pairing"),
    ("replicatord", "Remote widget sync"),
    ("routined", "Significant Locations"),
    ("rtcreportingd", "Diagnostics and usage reporting"),
    ("screensharingd", "Incoming screen sharing"),
    ("searchpartyd", "Find My items"),
    ("secd", "Keychain access control"),
    ("sharingd", "AirDrop and Handoff"),
    ("shazamd", "Shazam music recognition"),
    ("siriactionsd", "Shortcuts service"),
    ("siriknowledged", "Siri knowledge"),
    ("smbd", "File sharing (SMB)"),
    ("socketfilterfw", "Application firewall"),
    ("softwareupdated", "Software updates"),
    ("sshd", "Remote login (SSH)"),
    ("sshd-session", "Remote login session"),
    ("storedownloadd", "App Store downloads"),
    ("storekitagent", "In-app purchases"),
    ("swcd", "App and website links"),
    ("swtransparencyd", "Apple Intelligence checks"),
    ("syncdefaultsd", "App settings sync"),
    ("syspolicyd", "App security checks"),
    ("timed", "Clock sync"),
    ("tipsd", "Tips content"),
    ("translationd", "Translation service"),
    ("transparencyd", "iMessage key verification"),
    ("triald", "Feature trials and rollouts"),
    ("trustd", "Certificate checks"),
    ("usbmuxd", "iPhone and iPad connections"),
    ("usernoted", "Notification delivery"),
    ("videosubscriptionsd", "TV provider sign-in"),
    ("watchlistd", "Apple TV watchlist"),
    ("weatherd", "Weather data"),
    ("webprivacyd", "Tracking protection lists"),
    ("wifianalyticsd", "Wi-Fi analytics"),
    ("wifip2pd", "Direct Wi-Fi connections"),
];

/// The caller makes sure that the name belongs to a part of macOS, because any
/// program can call itself `apsd`.
pub fn plain_name(technical: &str) -> Option<&'static str> {
    let row = SERVICES
        .binary_search_by_key(&technical, |(name, _)| *name)
        .ok()?;
    Some(SERVICES[row].1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn the_table_is_sorted_and_every_service_is_found() {
        assert!(SERVICES.is_sorted_by(|a, b| a.0 < b.0));
        for (technical, plain) in SERVICES {
            assert_eq!(plain_name(technical), Some(*plain));
        }
        assert_eq!(plain_name("almanacd"), None);
        assert_eq!(plain_name("APSD"), None);
    }

    #[test]
    fn names_are_short_and_belong_to_one_service() {
        let names: BTreeSet<_> = SERVICES
            .iter()
            .map(|(_, plain)| plain.to_lowercase())
            .collect();
        assert_eq!(names.len(), SERVICES.len());
        for (_, plain) in SERVICES {
            let words = plain.split(' ').count();
            assert!((2..=4).contains(&words), "{plain}");
        }
    }

    /// Otherwise the service and the app could not be told apart in a list.
    #[test]
    fn no_service_is_called_like_an_app_of_macos() {
        let apps = [
            "app store",
            "apple tv",
            "find my",
            "font book",
            "game center",
            "image playground",
            "iphone mirroring",
            "photo booth",
            "quicktime player",
            "screen sharing",
            "screen time",
            "software update",
            "system information",
            "system settings",
            "time machine",
            "voice memos",
            "voiceover utility",
            "wireless diagnostics",
        ];
        for (_, plain) in SERVICES {
            assert!(!apps.contains(&plain.to_lowercase().as_str()), "{plain}");
        }
    }
}
