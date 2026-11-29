// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Group} from './group.js';
import {matchesAppPatterns} from './layout.js';
import {TabBar} from './tabBar.js';

const DETACH_OFFSET = 48;

// Change member state without the Shell's window animations, so switching
// tabs looks like a tab switch rather than a window animation.
function silently(window, change) {
    const actor = window.get_compositor_private();
    if (actor)
        Main.wm.skipNextEffect(actor);
    change();
}

const windowEffects = {
    hide(window) {
        if (!window.minimized)
            silently(window, () => window.minimize());
    },
    show(window) {
        silently(window, () => {
            if (window.minimized)
                window.unminimize();
        });
    },
    unmaximize(window) {
        silently(window, () => window.unmaximize());
    },
    unfullscreen(window) {
        silently(window, () => window.unmake_fullscreen());
    },
};

export default class WindowMergeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._groups = new Map(); // Group -> TabBar
        this._tracker = Shell.WindowTracker.get_default();

        const modes = Shell.ActionMode.NORMAL;
        Main.wm.addKeybinding('merge-toggle', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, modes, () => this._mergeToggle());
        Main.wm.addKeybinding('detach', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, modes, () => this._detach());

        this._pendingJoins = new Set();
        this._windowCreatedId = global.display.connect('window-created',
            (_d, window) => this._onWindowCreated(window));

        const startupSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._pendingJoins?.delete(startupSource);
            this._autoMergeExisting();
            return GLib.SOURCE_REMOVE;
        });
        this._pendingJoins.add(startupSource);
    }

    disable() {
        global.display.disconnect(this._windowCreatedId);
        for (const id of this._pendingJoins)
            GLib.Source.remove(id);
        this._pendingJoins = null;
        Main.wm.removeKeybinding('merge-toggle');
        Main.wm.removeKeybinding('detach');
        for (const group of [...this._groups.keys()])
            this._dissolve(group);
        this._groups = null;
        this._tracker = null;
        this._settings = null;
    }

    _appId(window) {
        return this._tracker.get_window_app(window)?.get_id() ?? null;
    }

    _eligible(window) {
        return window.get_window_type() === Meta.WindowType.NORMAL &&
            !window.is_skip_taskbar() &&
            !window.is_attached_dialog() &&
            !window.get_transient_for();
    }

    _shouldAutoMerge(window) {
        const patterns = this._settings.get_strv('auto-merge-apps');
        return matchesAppPatterns([
            this._appId(window),
            window.get_wm_class?.(),
            window.get_wm_class_instance?.(),
        ], patterns);
    }

    _groupOf(window) {
        for (const group of this._groups.keys()) {
            if (group.contains(window))
                return group;
        }
        return null;
    }

    _groupFor(appId) {
        for (const group of this._groups.keys()) {
            if (group.appId === appId)
                return group;
        }
        return null;
    }

    _mergeToggle() {
        const focused = global.display.focus_window;
        if (!focused || !this._eligible(focused))
            return;

        const existing = this._groupOf(focused);
        if (existing) {
            this._dissolve(existing);
            return;
        }

        const appId = this._appId(focused);
        if (!appId)
            return;
        const workspace = focused.get_workspace();
        const windows = global.display.list_all_windows().filter(w =>
            this._eligible(w) && this._appId(w) === appId);
        if (windows.length < 2) {
            Main.notify('Window Merge', 'Only one window of this app is open');
            return;
        }
        for (const w of windows) {
            if (w.get_workspace() !== workspace)
                w.change_workspace(workspace);
        }
        // Focused window first so it is the leftmost tab.
        const ordered = [focused, ...windows.filter(w => w !== focused)];
        this._create(appId, ordered, focused, focused);
        focused.activate(global.get_current_time());
    }

    _detach() {
        const focused = global.display.focus_window;
        const group = focused && this._groupOf(focused);
        if (!group) {
            Main.notify('Window Merge', 'The focused window is not in a group');
            return;
        }
        group.remove(focused);
        const {x, y, width, height} = group.frame;
        focused.move_resize_frame(false, x + DETACH_OFFSET, y + DETACH_OFFSET, width, height);
        if (group.windows.length < 2)
            this._dissolve(group);
        focused.activate(global.get_current_time());
    }

    // first-frame is emitted from the compositor's after-paint hook, while a
    // frame is still in progress. Changing window visibility there (minimize,
    // raise) trips a Mutter assertion and aborts the Shell, so the join runs
    // on the next idle.
    _onWindowCreated(window) {
        const actor = window.get_compositor_private();
        if (!actor)
            return;
        const id = actor.connect('first-frame', () => {
            actor.disconnect(id);
            if (!this._pendingJoins)
                return;
            const source = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._pendingJoins.delete(source);
                this._autoJoin(window);
                return GLib.SOURCE_REMOVE;
            });
            this._pendingJoins.add(source);
        });
    }

    _autoMergeExisting() {
        if (!this._groups)
            return;
        const byApp = new Map();
        for (const w of global.display.list_all_windows()) {
            if (!this._eligible(w) || this._groupOf(w) || !this._shouldAutoMerge(w))
                continue;
            const appId = this._appId(w);
            if (!appId)
                continue;
            if (!byApp.has(appId))
                byApp.set(appId, []);
            byApp.get(appId).push(w);
        }
        const focusedWindow = global.display.focus_window;
        for (const [appId, windows] of byApp.entries()) {
            if (windows.length < 2 || this._groupFor(appId))
                continue;
            const active = windows.includes(focusedWindow) ? focusedWindow : windows[0];
            const workspace = active.get_workspace();
            for (const w of windows) {
                if (w.get_workspace() !== workspace)
                    w.change_workspace(workspace);
            }
            const ordered = [active, ...windows.filter(w => w !== active)];
            this._create(appId, ordered, active, active);
        }
    }

    _autoJoin(window) {
        if (!this._groups || !window || !window.get_compositor_private() || !this._eligible(window))
            return;
        const appId = this._appId(window);
        if (!appId)
            return;

        const group = this._groupFor(appId);
        if (group) {
            if (group.contains(window))
                return;
            if (window.get_workspace() !== group.workspace)
                window.change_workspace(group.workspace);
            group.add(window);
            return;
        }

        if (!this._shouldAutoMerge(window))
            return;

        const others = global.display.list_all_windows().filter(w =>
            w !== window && this._eligible(w) && this._appId(w) === appId && !this._groupOf(w));
        if (others.length === 0)
            return;

        const anchor = others[0];
        const workspace = anchor.get_workspace();
        for (const w of [...others, window]) {
            if (w.get_workspace() !== workspace)
                w.change_workspace(workspace);
        }
        this._create(appId, [...others, window], window, anchor);
        window.activate(global.get_current_time());
    }

    _create(appId, windows, focused, anchor = focused) {
        let bar = null;
        const group = new Group(appId, windows, focused, () => {
            if (!bar)
                return;
            if (group.windows.length < 2)
                this._dissolve(group);
            else
                bar.sync();
        }, windowEffects, anchor);
        bar = new TabBar(group);
        this._groups.set(group, bar);
    }

    _dissolve(group) {
        const bar = this._groups.get(group);
        if (!bar)
            return;
        this._groups.delete(group);
        bar.destroy();
        group.destroy();
    }
}
