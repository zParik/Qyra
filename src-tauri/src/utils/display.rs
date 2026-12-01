//! Linux display workarounds applied before GTK and WebKit start.

use std::path::Path;

/// Whether any display card under `drm` (normally `/sys/class/drm`) is
/// driven by `amdgpu`.
pub fn has_amdgpu(drm: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(drm) else { return false };
    entries.flatten().any(|e| {
        let name = e.file_name();
        let name = name.to_string_lossy();
        // card0, card1, ...; card0-DP-1 and the like are connectors.
        name.starts_with("card")
            && name[4..].bytes().all(|b| b.is_ascii_digit())
            && std::fs::read_link(e.path().join("device/driver"))
                .is_ok_and(|d| d.file_name().is_some_and(|n| n == "amdgpu"))
    })
}

/// WebKitGTK times frames by waiting on the display's vblank through DRM.
/// On amdgpu that wait can stall for good: the window stops redrawing while
/// clicks and keys still reach the page underneath (issue #87). WebKit's timer
/// monitor avoids it, at a fixed 60 fps instead of the panel's rate, so it is
/// only switched on where an AMD GPU drives a display. A value the user sets
/// wins (`0` keeps the DRM monitor). WebKit reads it in this process when it
/// first creates a monitor, so it is set at startup, before GTK.
pub fn apply_vblank_workaround() {
    if std::env::var_os("WEBKIT_FORCE_VBLANK_TIMER").is_none() && has_amdgpu(Path::new("/sys/class/drm")) {
        std::env::set_var("WEBKIT_FORCE_VBLANK_TIMER", "1");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    /// A fake `/sys/class/drm`: `cards` as (name, driver) with each card's
    /// `device/driver` a symlink ending in the driver's name, as sysfs has it.
    fn drm_dir(cards: &[(&str, &str)]) -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        let drivers = root.path().join("bus/pci/drivers");
        for (card, driver) in cards {
            std::fs::create_dir_all(drivers.join(driver)).unwrap();
            let device = root.path().join(card).join("device");
            std::fs::create_dir_all(&device).unwrap();
            symlink(drivers.join(driver), device.join("driver")).unwrap();
        }
        root
    }

    #[test]
    fn finds_an_amdgpu_card() {
        let d = drm_dir(&[("card1", "amdgpu")]);
        assert!(has_amdgpu(d.path()));
    }

    #[test]
    fn finds_amdgpu_beside_another_gpu() {
        let d = drm_dir(&[("card0", "i915"), ("card1", "amdgpu")]);
        assert!(has_amdgpu(d.path()));
    }

    #[test]
    fn ignores_other_drivers() {
        let d = drm_dir(&[("card0", "i915"), ("card1", "nvidia")]);
        assert!(!has_amdgpu(d.path()));
    }

    #[test]
    fn ignores_connector_entries() {
        // card0-DP-1 and the like are connectors, not cards.
        let d = drm_dir(&[("card0-DP-1", "amdgpu"), ("card0", "i915")]);
        assert!(!has_amdgpu(d.path()));
    }

    #[test]
    fn missing_directory_is_no_amdgpu() {
        assert!(!has_amdgpu(Path::new("/nonexistent/drm")));
    }
}
