// SPDX-License-Identifier: GPL-2.0-or-later
import {
    fillRect,
    halfRect,
    defaultRestoreRect,
    clampFrame,
    fitToWorkArea,
    detectTileSide,
    inferSnapState,
} from './layout.js';

// Edge tiling maximizes only one axis; either axis pins the window.
function isMaximized(w) {
    return w.maximized_horizontally || w.maximized_vertically;
}

function sameRect(a, b) {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function containsCenter(rect, area) {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    return cx >= area.x && cx <= area.x + area.width &&
        cy >= area.y && cy <= area.y + area.height;
}

// Only the active member is visible; the others stay minimized until their
// tab is activated, so nothing has to follow the active window's geometry.
export class Group {
    constructor(appId, windows, focused, onChange, wm) {
        this.appId = appId;
        this.windows = [];
        this.active = focused;
        this.workspace = focused.get_workspace();
        this._onChange = onChange;
        this._wm = wm;
        this._signals = [];
        this._hidden = new Set(); // members minimized by the group
        this._pendingTile = false;
        this._ignoreRect = null;
        this._snapState = null;

        const workArea = focused.get_work_area_current_monitor();
        this._workArea = workArea;
        if ((focused.maximized_horizontally && focused.maximized_vertically) || focused.is_fullscreen()) {
            this.frame = fillRect(workArea);
            this._snapState = 'full';
            this._restoreFrame = defaultRestoreRect(workArea);
        } else if (focused.maximized_vertically && !focused.maximized_horizontally) {
            const side = detectTileSide(focused.get_frame_rect(), workArea);
            this.frame = side ? halfRect(workArea, side) : fillRect(workArea);
            this._snapState = side ?? 'full';
            this._restoreFrame = defaultRestoreRect(workArea);
        } else {
            this.frame = this._frameFor(focused);
            this._snapState = inferSnapState(this.frame, workArea);
            this._restoreFrame = this._snapState
                ? defaultRestoreRect(workArea)
                : {...this.frame};
        }

        for (const w of windows)
            this._attach(w);
        this._show(focused);
        for (const w of this.windows) {
            if (w !== focused)
                this._hide(w);
        }
        this._changed();
    }

    contains(window) {
        return this.windows.includes(window);
    }

    add(window) {
        this._attach(window);
        this.activate(window);
    }

    // Mutter unminimizes inside activate() and starts the effect right there,
    // so the window is shown silently before it is activated.
    activate(window) {
        this._activate(window);
        window.activate(global.get_current_time());
    }

    // Restore from full-fill or half-tile (triggered by Super+Down / unmaximize).
    restore(window) {
        if (window !== this.active)
            return false;
        const workArea = this._workAreaFor(window, this.frame);
        const currentSnap = this._snapState ?? inferSnapState(this.frame, workArea);
        if (!currentSnap && !isMaximized(window))
            return false;
        this._pendingTile = false;
        if (isMaximized(window))
            this._wm.unmaximize(window);
        const target = fitToWorkArea(this._restoreFrame ?? defaultRestoreRect(workArea), workArea);
        this._placeFrame(window, target, null, workArea);
        return true;
    }

    // Move the group to another monitor while preserving full-fill or half-tile state.
    moveToMonitor(window, workArea) {
        if (window !== this.active)
            return false;
        const fromWorkArea = this._workAreaFor(window, this.frame);
        const snap = this._snapState ?? inferSnapState(this.frame, fromWorkArea);
        this._pendingTile = false;
        if (window.is_fullscreen())
            this._wm.unfullscreen(window);
        if (isMaximized(window))
            this._wm.unmaximize(window);

        let target;
        if (snap === 'full')
            target = fillRect(workArea);
        else if (snap === 'left' || snap === 'right')
            target = halfRect(workArea, snap);
        else
            target = fitToWorkArea(this.frame, workArea);

        if (!snap)
            this._restoreFrame = {...target};
        this._placeFrame(window, target, snap, workArea);
        return true;
    }

    // Take a window out of the group, leaving it visible where the group was.
    remove(window) {
        this._detach(window);
        this._show(window);
        if (this.active === window) {
            if (this.windows.length < 2)
                this.active = this.windows[0] ?? null;
            else
                this._activateNext(0);
        }
        this._changed();
    }

    move(window, index) {
        const from = this.windows.indexOf(window);
        if (from < 0 || from === index)
            return;
        this.windows.splice(from, 1);
        this.windows.splice(index, 0, window);
        this._changed();
    }

    destroy() {
        this._pendingTile = false;
        this._ignoreRect = null;
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        const active = this.active;
        const workArea = active ? this._workAreaFor(active, this.frame) : this._workArea;
        const snap = this._snapState ?? (workArea ? inferSnapState(this.frame, workArea) : null);
        for (const w of this.windows) {
            if (w === active && snap === 'full') {
                if (w.is_fullscreen())
                    this._wm.unfullscreen(w);
                if (!w.maximized_horizontally || !w.maximized_vertically)
                    this._wm.maximize(w);
                if (this._hidden.delete(w) || w.minimized)
                    this._wm.show(w);
            } else if (w === active && (snap === 'left' || snap === 'right') && workArea) {
                this._show(w, false);
                w.move_resize_frame(true, this.frame.x, workArea.y, this.frame.width, workArea.height);
            } else {
                this._show(w, w === active && this._hidden.has(w));
            }
        }
        this.windows = [];
        this.active = null;
        this._onChange = null;
    }

    _changed() {
        this._onChange?.();
    }

    _connect(obj, name, cb) {
        this._signals.push([obj, obj.connect(name, cb)]);
    }

    _attach(w) {
        this.windows.push(w);
        this._connect(w, 'position-changed', () => this._onGeometry(w));
        this._connect(w, 'size-changed', () => this._onGeometry(w));
        this._connect(w, 'notify::maximized-horizontally', () => this._onMaximize(w));
        this._connect(w, 'notify::maximized-vertically', () => this._onMaximize(w));
        this._connect(w, 'notify::minimized', () => this._changed());
        this._connect(w, 'notify::fullscreen', () => this._onFullscreen(w));
        this._connect(w, 'notify::title', () => this._changed());
        this._connect(w, 'workspace-changed', () => this._onWorkspace(w));
        this._connect(w, 'focus', () => this._activate(w));
        this._connect(w, 'unmanaged', () => this._onUnmanaged(w));
    }

    _detach(w) {
        this.windows = this.windows.filter(x => x !== w);
        this._hidden.delete(w);
        this._signals = this._signals.filter(([obj, id]) => {
            if (obj !== w)
                return true;
            obj.disconnect(id);
            return false;
        });
    }

    _frameFor(w) {
        const r = w.get_frame_rect();
        return clampFrame({x: r.x, y: r.y, width: r.width, height: r.height},
            w.get_work_area_current_monitor());
    }

    _workAreaFor(w, rect) {
        const wa = w.get_work_area_current_monitor();
        if (containsCenter(rect, wa))
            return wa;
        if (this._workArea && containsCenter(rect, this._workArea))
            return this._workArea;
        return wa;
    }

    _hide(w) {
        this._hidden.add(w);
        this._wm.hide(w);
    }

    // Make a window visible at the group frame. Grouped windows are never
    // maximized or fullscreen: Mutter would pin them to the whole work area
    // and leave no band for the strip.
    _show(w, place = true) {
        if (w.is_fullscreen())
            this._wm.unfullscreen(w);
        if (isMaximized(w))
            this._wm.unmaximize(w);
        if (this._hidden.delete(w) || w.minimized)
            this._wm.show(w);
        if (!place)
            return;
        const current = w.get_frame_rect();
        if (!sameRect(current, this.frame)) {
            this._ignoreRect = current;
            w.move_resize_frame(true, this.frame.x, this.frame.y, this.frame.width, this.frame.height);
        }
    }

    _activate(w) {
        if (w === this.active)
            return;
        this._pendingTile = false;
        this._ignoreRect = null;
        const previous = this.active;
        this.active = w;
        this._show(w);
        if (previous && this.contains(previous))
            this._hide(previous);
        this._changed();
    }

    _activateNext(index) {
        const next = this.windows[Math.min(index, this.windows.length - 1)];
        this.active = null;
        if (next)
            this.activate(next);
    }

    _onUnmanaged(w) {
        const index = this.windows.indexOf(w);
        this._detach(w);
        if (this.active === w) {
            this._pendingTile = false;
            if (this.windows.length < 2) {
                const next = this.windows[0] ?? null;
                this.active = next;
                this._changed();
                if (next)
                    next.activate(global.get_current_time());
                return;
            }
            this._activateNext(index);
        }
        this._changed();
    }

    _onGeometry(w) {
        if (w !== this.active)
            return;

        const rect = w.get_frame_rect();
        if (this._ignoreRect && sameRect(rect, this._ignoreRect))
            return;
        this._ignoreRect = null;

        if (this._pendingTile) {
            if (!w.maximized_vertically) {
                this._pendingTile = false;
            } else if (w.maximized_horizontally) {
                this._pendingTile = false;
                this._applyFullMaximize(w);
                return;
            } else {
                const workArea = this._workAreaFor(w, rect);
                if (rect.y <= workArea.y + 4) {
                    const side = detectTileSide(rect, workArea);
                    if (side) {
                        this._pendingTile = false;
                        this._applyHalfTile(w, side, workArea);
                        return;
                    }
                }
                return;
            }
        }

        const workArea = this._workAreaFor(w, rect);
        this._workArea = workArea;
        const frame = clampFrame({x: rect.x, y: rect.y, width: rect.width, height: rect.height}, workArea);
        if (sameRect(frame, this.frame))
            return;
        this.frame = frame;
        this._snapState = inferSnapState(frame, workArea);
        if (!this._snapState)
            this._restoreFrame = {...frame};
        this._changed();
    }

    // Handle full maximize (Super+Up) and edge tiling (Super+Left / Super+Right)
    // while preserving the band at the top for the tab strip.
    _onMaximize(w) {
        if (w !== this.active || !isMaximized(w))
            return;
        if (w.maximized_horizontally && w.maximized_vertically) {
            this._pendingTile = false;
            this._applyFullMaximize(w);
            return;
        }
        if (w.maximized_vertically && !w.maximized_horizontally) {
            const rect = w.get_frame_rect();
            const workArea = this._workAreaFor(w, rect);
            const side = rect.y <= workArea.y + 4 ? detectTileSide(rect, workArea) : null;
            if (side) {
                this._pendingTile = false;
                this._applyHalfTile(w, side, workArea);
            } else {
                // On Wayland, frame_rect updates asynchronously after the tile configure.
                this._pendingTile = true;
            }
            return;
        }
        this._pendingTile = false;
        const workArea = this._workAreaFor(w, this.frame);
        this._wm.unmaximize(w);
        this._placeFrame(w, {
            x: workArea.x,
            y: this.frame.y,
            width: workArea.width,
            height: this.frame.height,
        }, null, workArea);
    }

    _onFullscreen(w) {
        if (w === this.active && w.is_fullscreen()) {
            this._pendingTile = false;
            const workArea = this._workAreaFor(w, this.frame);
            if (!this._snapState && !inferSnapState(this.frame, workArea))
                this._restoreFrame = {...this.frame};
            this._wm.unfullscreen(w);
            this._placeFrame(w, fillRect(workArea), 'full', workArea);
            return;
        }
        this._changed();
    }

    _applyFullMaximize(w) {
        const workArea = this._workAreaFor(w, this.frame);
        if (!this._snapState && !inferSnapState(this.frame, workArea))
            this._restoreFrame = {...this.frame};
        this._wm.unmaximize(w);
        this._placeFrame(w, fillRect(workArea), 'full', workArea);
    }

    _applyHalfTile(w, side, workArea) {
        const currentSnap = this._snapState ?? inferSnapState(this.frame, workArea);
        this._wm.unmaximize(w);
        if (currentSnap === side) {
            const target = fitToWorkArea(this._restoreFrame ?? defaultRestoreRect(workArea), workArea);
            this._placeFrame(w, target, null, workArea);
            return;
        }
        if (!currentSnap)
            this._restoreFrame = {...this.frame};
        this._placeFrame(w, halfRect(workArea, side), side, workArea);
    }

    _placeFrame(w, target, snapState, workArea = null) {
        const current = w.get_frame_rect();
        this._ignoreRect = sameRect(current, target) ? null : current;
        if (workArea)
            this._workArea = workArea;
        this._snapState = snapState;
        this.frame = target;
        w.move_resize_frame(true, target.x, target.y, target.width, target.height);
        this._changed();
    }

    _onWorkspace(w) {
        const ws = w.get_workspace();
        if (!ws || ws === this.workspace)
            return;
        this.workspace = ws;
        for (const other of this.windows) {
            if (other !== w)
                other.change_workspace(ws);
        }
        this._changed();
    }
}
