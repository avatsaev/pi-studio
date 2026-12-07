//! The native menu bar, drawn from the shell's model ([`pistudiodesktop_shell::menus`]) and drawn
//! again after a change to the registry view only when the bar would differ ([`Shown`]). On macOS the
//! standard application, Edit and Window menus stay: without an Edit menu the copy, paste and
//! select-all shortcuts stop working in the webview.
//!
//! "Check for Updates…" (U10) is drawn where [`menus::in_application_menu`] says: after About in the
//! macOS application menu, in a Help menu elsewhere. It is enabled as the update's state allows
//! ([`Runner::check_enabled`]); the bar is drawn again when that changes.
//!
//! A click runs off the event loop ([`pistudiodesktop_shell::menus::handle_click`] blocks on
//! dialogs and on the owner thread). A switch is the page command's own path
//! ([`crate::daemons::switch_window`]); "Manage Daemons…" shows the window and tells the page;
//! "Check for Updates…" runs `update.check` and answers with a dialog ([`Runner::menu_check`]).
//!
//! "Show the Welcome Tour" (O8) closes Help on every system: after "Check for Updates…" on Linux and
//! Windows, alone in a Help menu after Window on macOS, which has none otherwise. A click shows the window
//! and emits [`TOUR_EVENT`]. It, and every Daemons item, is disabled until the first-run onboarding is
//! finished (O7): [`OnboardingGate`] says, and the bar is drawn again when it opens.

use std::sync::{Arc, Mutex, PoisonError};

use pistudiodesktop_shell::Services;
use pistudiodesktop_shell::menus::{self, Click, Menu as Model};
use serde_json::Value;
use tauri::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter as _, Manager as _, Runtime};

use crate::bridge::{Bridge, OnboardingGate};
use crate::daemons::switch_window;
use crate::services::{MAIN_WINDOW, bring_forward};
use crate::update::{Runner, check_menu_entry};

/// The event the page is told to show the Daemons screen with.
pub const MANAGE_EVENT: &str = "daemons_manage";
/// The event the page is told to show the Welcome Tour with (no payload).
pub const TOUR_EVENT: &str = "onboarding_tour";
/// The label of the tour's item: the model's (`menus::model`; a test compares them).
const TOUR_LABEL: &str = "Show the Welcome Tour";

/// What a bar is drawn from: the daemons menu, the onboarding gate and whether "Check for Updates…" is enabled.
type Drawn = (Model, bool, bool);

/// The bar last set. macOS replaces the whole menu bar on every `set_menu`: the titles flash and an open menu
/// closes. A registry change that draws the same bar (each step of a daemon download's progress) sets nothing.
#[derive(Default)]
pub struct Shown(Mutex<Option<Drawn>>);

/// Whether the first-run onboarding is over, as the owner thread last said ([`OnboardingGate`]). Locked
/// where there is no gate: the app manages one before its first menu is drawn.
fn onboarding_done<R: Runtime>(handle: &AppHandle<R>) -> bool {
    handle.try_state::<Arc<OnboardingGate>>().is_some_and(|gate| gate.is_done())
}

/// Whether "Check for Updates…" may be clicked now.
fn check_enabled<R: Runtime>(handle: &AppHandle<R>) -> bool {
    handle.try_state::<Arc<Runner>>().is_some_and(|runner| runner.check_enabled())
}

/// "Check for Updates…", enabled as the update's state allows.
fn check_item<R: Runtime>(handle: &AppHandle<R>) -> tauri::Result<MenuItem<R>> {
    let label = check_menu_entry().map_or("Check for Updates…", |(_, label)| label);
    MenuItem::with_id(handle, menus::UPDATE_CHECK_ID, label, check_enabled(handle), None::<&str>)
}

/// "Show the Welcome Tour", enabled once the onboarding is over.
fn tour_item<R: Runtime>(handle: &AppHandle<R>, unlocked: bool) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(handle, menus::TOUR_ID, TOUR_LABEL, unlocked, None::<&str>)
}

/// The whole bar around the daemons menu. `unlocked` is false while the onboarding is open: the tour is disabled
/// (`daemons` is the model drawn with the same gate).
fn bar<R: Runtime>(handle: &AppHandle<R>, daemons: &Model, unlocked: bool) -> tauri::Result<Menu<R>> {
    let menu = Menu::new(handle)?;
    let check = check_item(handle)?;
    let tour = tour_item(handle, unlocked)?;
    if cfg!(target_os = "macos") {
        let name = handle.package_info().name.clone();
        let app = Submenu::with_items(
            handle,
            name,
            true,
            &[
                &PredefinedMenuItem::about(handle, None, None)?,
                &check,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::services(handle, None)?,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::hide(handle, None)?,
                &PredefinedMenuItem::hide_others(handle, None)?,
                &PredefinedMenuItem::show_all(handle, None)?,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::quit(handle, None)?,
            ],
        )?;
        let edit = Submenu::with_items(
            handle,
            "Edit",
            true,
            &[
                &PredefinedMenuItem::undo(handle, None)?,
                &PredefinedMenuItem::redo(handle, None)?,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::cut(handle, None)?,
                &PredefinedMenuItem::copy(handle, None)?,
                &PredefinedMenuItem::paste(handle, None)?,
                &PredefinedMenuItem::select_all(handle, None)?,
            ],
        )?;
        menu.append(&app)?;
        menu.append(&edit)?;
    }
    menu.append(&submenu(handle, daemons)?)?;
    if !menus::in_application_menu(menus::UPDATE_CHECK_ID) {
        let help = check_menu_entry().map_or(menus::HELP_MENU, |(menu, _)| menu);
        menu.append(&Submenu::with_items(handle, help, true, &[&check, &tour])?)?;
    }
    if cfg!(target_os = "macos") {
        let window = Submenu::with_items(
            handle,
            "Window",
            true,
            &[&PredefinedMenuItem::minimize(handle, None)?, &PredefinedMenuItem::maximize(handle, None)?, &PredefinedMenuItem::close_window(handle, None)?],
        )?;
        menu.append(&window)?;
        // macOS has no Help menu otherwise (the check is in the application menu): it holds the tour alone.
        if menus::in_application_menu(menus::UPDATE_CHECK_ID) {
            menu.append(&Submenu::with_items(handle, menus::HELP_MENU, true, &[&tour])?)?;
        }
    }
    Ok(menu)
}

fn submenu<R: Runtime>(handle: &AppHandle<R>, model: &Model) -> tauri::Result<Submenu<R>> {
    let submenu = Submenu::new(handle, &model.label, true)?;
    for item in &model.items {
        if item.separator {
            submenu.append(&PredefinedMenuItem::separator(handle)?)?;
        } else if item.id.starts_with(menus::ENTRY_PREFIX) {
            submenu.append(&CheckMenuItem::with_id(handle, &item.id, &item.label, item.enabled, item.checked, None::<&str>)?)?;
        } else {
            submenu.append(&MenuItem::with_id(handle, &item.id, &item.label, item.enabled, None::<&str>)?)?;
        }
    }
    Ok(submenu)
}

/// Draw the bar for the registry `view` (`daemon.list`'s answer, or the `daemons_changed` event's).
/// Hops to the main thread, which owns the menus.
pub fn rebuild<R: Runtime>(handle: &AppHandle<R>, view: &Value) {
    let unlocked = onboarding_done(handle);
    let model = menus::daemons_menu_gated(view, unlocked);
    let on_main = handle.clone();
    if let Err(e) = handle.run_on_main_thread(move || {
        if let Err(e) = draw(&on_main, model, unlocked) {
            log::warn!("the native menu could not be drawn: {e}");
        }
    }) {
        log::warn!("the native menu could not be drawn: {e}");
    }
}

/// Set the bar for `daemons` unless the one on screen was drawn from the same state ([`Shown`]). Answers
/// whether it was set. Runs on the main thread.
fn draw<R: Runtime>(handle: &AppHandle<R>, daemons: Model, unlocked: bool) -> tauri::Result<bool> {
    let drawn = (daemons, unlocked, check_enabled(handle));
    let shown = handle.state::<Shown>();
    let mut last = shown.0.lock().unwrap_or_else(PoisonError::into_inner);
    if last.as_ref() == Some(&drawn) {
        return Ok(false);
    }
    handle.set_menu(bar(handle, &drawn.0, unlocked)?)?;
    *last = Some(drawn);
    Ok(true)
}

/// Draw the first bar once the owner thread answers, off the calling thread.
pub fn install<R: Runtime>(handle: AppHandle<R>) {
    std::thread::spawn(move || {
        let Some(bridge) = handle.try_state::<Bridge>() else { return };
        match bridge.access().execute("daemon.list", Value::Null) {
            Ok(view) => rebuild(&handle, &view),
            Err(e) => log::warn!("the native menu was not drawn: {e}"),
        }
    });
}

/// A click on an item of the bar. Ids the daemons menu does not own (the standard items) are
/// not ours.
pub fn on_event<R: Runtime>(handle: &AppHandle<R>, event: MenuEvent) {
    let handle = handle.clone();
    if event.id().as_ref() == menus::UPDATE_CHECK_ID {
        std::thread::spawn(move || match handle.try_state::<Arc<Runner>>() {
            Some(runner) => runner.menu_check(),
            None => log::warn!("a menu click came before the app was ready"),
        });
        return;
    }
    if event.id().as_ref() == menus::TOUR_ID {
        std::thread::spawn(move || tour(&handle));
        return;
    }
    let Some(click) = menus::click_of(event.id().as_ref()) else { return };
    std::thread::spawn(move || run(&handle, &click));
}

/// A click on "Show the Welcome Tour": show the window and tell the page. Nothing happens while the onboarding
/// is open (the item is disabled, but a menu drawn a moment ago may still be on screen).
fn tour<R: Runtime>(handle: &AppHandle<R>) {
    if !onboarding_done(handle) {
        return;
    }
    bring_forward(handle);
    if let Err(e) = handle.emit(TOUR_EVENT, ()) {
        log::warn!("the page could not be told to show the welcome tour: {e}");
    }
}

fn run<R: Runtime>(handle: &AppHandle<R>, click: &Click) {
    let (Some(bridge), Some(services)) = (handle.try_state::<Bridge>(), handle.try_state::<Services>()) else {
        log::warn!("a menu click came before the app was ready");
        return;
    };
    let switch = |id: &str| match handle.get_webview_window(MAIN_WINDOW) {
        Some(window) => switch_window(handle, &window, id),
        None => Err("there is no window".to_owned()),
    };
    let manage = || {
        bring_forward(handle);
        if let Err(e) = handle.emit(MANAGE_EVENT, ()) {
            log::warn!("the page could not be told to show the daemons: {e}");
        }
    };
    menus::handle_click(&services, &bridge.access(), click, switch, manage);
}

#[cfg(test)]
mod tests {
    use pistudiodesktop_engine::Session;
    use pistudiodesktop_shell::AppShell;
    use serde_json::json;
    use tauri::menu::MenuItemKind;
    use tauri::test::{MockRuntime, mock_app};

    use super::*;

    /// The ids and enabled states of the items of the submenu called `label`, in order.
    fn items_of(menu: &Menu<MockRuntime>, label: &str) -> Option<Vec<(String, bool)>> {
        let items = menu.items().unwrap();
        let submenu = items.iter().find_map(|item| match item {
            MenuItemKind::Submenu(submenu) if submenu.text().is_ok_and(|text| text == label) => Some(submenu),
            _ => None,
        })?;
        Some(
            submenu
                .items()
                .unwrap()
                .iter()
                .filter_map(|item| match item {
                    MenuItemKind::MenuItem(item) => Some((item.id().as_ref().to_owned(), item.is_enabled().unwrap())),
                    _ => None,
                })
                .collect(),
        )
    }

    #[test]
    fn the_tour_item_is_the_shell_models_and_the_registry_names_help() {
        let mut app = AppShell::new(Session::new(), Services::default());
        let bar = menus::model(&mut app);
        let help = bar.iter().find(|menu| menu.label == menus::HELP_MENU).unwrap();
        let tour = help.items.iter().find(|item| item.id == menus::TOUR_ID).unwrap();
        assert_eq!(tour.label, TOUR_LABEL);
        assert_eq!(check_menu_entry().map(|(menu, _)| menu), Some(menus::HELP_MENU));
    }

    #[test]
    fn the_bar_draws_the_tour_in_help_after_the_check_and_enables_it_with_the_gate() {
        let app = mock_app();
        let view = json!({"currentId": "local", "local": {"state": "running"}, "entries": [{"id": "local", "kind": "local", "name": "This machine"}]});
        for unlocked in [false, true] {
            let menu = bar(app.handle(), &menus::daemons_menu_gated(&view, unlocked), unlocked).unwrap();
            let help = items_of(&menu, menus::HELP_MENU).unwrap();
            let tour = (menus::TOUR_ID.to_owned(), unlocked);
            if menus::in_application_menu(menus::UPDATE_CHECK_ID) {
                // macOS: the check is in the application menu, and Help holds the tour alone, after Window.
                assert_eq!(help, [tour]);
                assert!(matches!(menu.items().unwrap().last(), Some(MenuItemKind::Submenu(last)) if last.text().is_ok_and(|text| text == menus::HELP_MENU)));
            } else {
                assert_eq!(help.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(), [menus::UPDATE_CHECK_ID, menus::TOUR_ID]);
                assert_eq!(help[1], tour);
            }
            let daemons = items_of(&menu, menus::DAEMONS_MENU).unwrap();
            assert!(daemons.iter().filter(|(id, _)| id == menus::MANAGE_ID).all(|(_, enabled)| *enabled == unlocked), "{daemons:?}");
        }
    }

    #[test]
    fn the_bar_is_set_again_only_when_it_would_differ() {
        let app = mock_app();
        app.manage(Shown::default());
        let downloading = |received: u64| json!({"currentId": "local", "local": {"state": "downloading", "received": received, "total": 100}, "entries": [{"id": "local", "kind": "local", "name": "This machine"}]});
        let running = json!({"currentId": "local", "local": {"state": "running"}, "entries": [{"id": "local", "kind": "local", "name": "This machine"}]});
        let set = |view: &Value, unlocked: bool| draw(app.handle(), menus::daemons_menu_gated(view, unlocked), unlocked).unwrap();
        assert!(set(&downloading(1), false));
        assert!(!set(&downloading(2), false), "a download's progress draws the same bar");
        assert!(!set(&downloading(99), false));
        assert!(set(&downloading(99), true), "the gate opening changes the bar");
        assert!(set(&running, true), "the local daemon's state changes the bar");
        assert!(!set(&running, true));
    }
}
