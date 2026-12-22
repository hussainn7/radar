//! Chooses the geolocation database: an imported one if present, otherwise the
//! bundled one, otherwise none.

use radar_core::geo::{Bundled, Mmdb};
use radar_protocol::{GeoLookup, GeoStatus, NoGeo, Place};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{fs, io};

pub struct GeoFiles {
    /// `None` if the program runs outside its bundle.
    bundled: Option<PathBuf>,
    imported: PathBuf,
}

impl GeoFiles {
    pub fn new(resources: Option<&Path>, data: &Path) -> Self {
        Self {
            bundled: resources.map(|path| path.join("geo/radar-geo.bin")),
            imported: data.join("geo/imported.mmdb"),
        }
    }

    pub fn open(&self) -> Arc<dyn GeoLookup> {
        if self.imported.exists() {
            // A broken import is reported, not silently replaced.
            return match Mmdb::open(&self.imported) {
                Ok(database) => Arc::new(database),
                Err(error) => Arc::new(Broken(error.to_string())),
            };
        }
        let Some(bundled) = self.bundled.as_ref().filter(|path| path.exists()) else {
            return Arc::new(NoGeo);
        };
        match Bundled::open(bundled) {
            Ok(database) => Arc::new(database),
            Err(error) => Arc::new(Broken(error.to_string())),
        }
    }

    /// Copies a database after checking that it can be used.
    pub fn import(&self, source: &Path) -> Result<(), String> {
        Mmdb::open(source).map_err(|e| e.to_string())?;
        let copy = || -> io::Result<()> {
            if let Some(parent) = self.imported.parent() {
                fs::create_dir_all(parent)?;
            }
            let temporary = self.imported.with_extension("tmp");
            fs::copy(source, &temporary)?;
            fs::rename(temporary, &self.imported)
        };
        copy().map_err(|e| e.to_string())
    }

    pub fn remove_import(&self) -> io::Result<()> {
        match fs::remove_file(&self.imported) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }
}

struct Broken(String);

impl GeoLookup for Broken {
    fn lookup(&self, _ip: IpAddr) -> Option<Place> {
        None
    }

    fn status(&self) -> GeoStatus {
        GeoStatus::Failed {
            reason: self.0.clone(),
        }
    }
}
