// Minimal stand-ins for Meta.Window / Meta.Display with Wayland-like
// asynchronous geometry: requests are queued and applied by flush().

export const WORK_AREA = {x: 0, y: 32, width: 1920, height: 1048};
export const WORK_AREA_2 = {x: 1920, y: 0, width: 1080, height: 1920};
export const WORK_AREA_3 = {x: 400, y: 1080, width: 1536, height: 928};
const MONITORS = [WORK_AREA, WORK_AREA_2, WORK_AREA_3];

function monitorForRect(rect) {
    let best = 0;
    let bestArea = -1;
    for (let i = 0; i < MONITORS.length; i++) {
        const m = MONITORS[i];
        const ox = Math.max(0, Math.min(rect.x + rect.width, m.x + m.width) - Math.max(rect.x, m.x));
        const oy = Math.max(0, Math.min(rect.y + rect.height, m.y + m.height) - Math.max(rect.y, m.y));
        const area = ox * oy;
        if (area > bestArea) {
            bestArea = area;
            best = i;
        }
    }
    return best;
}

class Emitter {
    constructor() {
        this._handlers = new Map();
        this._nextId = 1;
    }

    connect(name, cb) {
        const id = this._nextId++;
        this._handlers.set(id, {name, cb});
        return id;
    }

    disconnect(id) {
        this._handlers.delete(id);
    }

    emit(name, ...args) {
        for (const {name: n, cb} of [...this._handlers.values()]) {
            if (n === name)
                cb(this, ...args);
        }
    }

    handlerCount() {
        return this._handlers.size;
    }
}

export class FakeDisplay extends Emitter {}

export class FakeWindow extends Emitter {
    constructor(name, rect, {maximized = false, tiled = null, fullscreen = false, workspace = 'ws0', monitor = 0} = {}) {
        super();
        this.name = name;
        this._monitor = monitor;
        const wa = MONITORS[monitor];
        if (maximized || fullscreen) {
            this.rect = {...wa};
        } else if (tiled === 'left') {
            this.rect = {x: wa.x, y: wa.y, width: Math.floor(wa.width / 2), height: wa.height};
        } else if (tiled === 'right') {
            const half = Math.floor(wa.width / 2);
            this.rect = {x: wa.x + half, y: wa.y, width: wa.width - half, height: wa.height};
        } else {
            this.rect = {...rect};
        }
        this._saved = {...rect};
        this._maxH = maximized;
        this._maxV = maximized || Boolean(tiled);
        this._fullscreen = fullscreen;
        this._workspace = workspace;
        this._queue = [];
        this.requests = []; // every move_resize_frame call, in order
        this.minimized = false;
    }

    get_frame_rect() { return {...this.rect}; }
    get_monitor() { return this._monitor; }
    get_work_area_current_monitor() { return {...MONITORS[this._monitor]}; }
    get_work_area_for_monitor(monitor) { return {...MONITORS[monitor]}; }
    get_workspace() { return this._workspace; }
    get maximized_horizontally() { return this._maxH; }
    get maximized_vertically() { return this._maxV; }
    is_maximized() { return this._maxH && this._maxV; }
    is_fullscreen() { return this._fullscreen; }
    get_title() { return this.name; }

    move_resize_frame(userOp, x, y, width, height) {
        this.requests.push({x, y, width, height});
        if (this._maxH || this._maxV || this._fullscreen)
            return; // Mutter's constraints keep the window pinned
        const wa = MONITORS[this._monitor];
        if (!userOp) {
            const right = wa.x + wa.width;
            const bottom = wa.y + wa.height;
            x = Math.max(wa.x, Math.min(x, right - width));
            y = Math.max(wa.y, Math.min(y, bottom - height));
        }
        this._queue.push({x, y, width, height});
    }

    // Simulate Super+Up (full maximize)
    maximize() {
        const wa = MONITORS[this._monitor];
        this._saved = {...this.rect};
        this._maxH = true;
        this._maxV = true;
        this._queue.push({...wa});
        this.emit('notify::maximized-horizontally');
        this.emit('notify::maximized-vertically');
    }

    // Simulate Super+Left / Super+Right (async Wayland edge tile)
    tile(side) {
        const wa = MONITORS[this._monitor];
        this._saved = {...this.rect};
        this._maxH = false;
        this._maxV = true;
        const half = Math.floor(wa.width / 2);
        const rect = side === 'left'
            ? {x: wa.x, y: wa.y, width: half, height: wa.height}
            : {x: wa.x + half, y: wa.y, width: wa.width - half, height: wa.height};
        this._queue.push(rect);
        this.emit('notify::maximized-vertically');
    }

    unmaximize() {
        if (!this._maxH && !this._maxV)
            return;
        const wasH = this._maxH;
        const wasV = this._maxV;
        this._maxH = false;
        this._maxV = false;
        this._queue.push({...this._saved});
        if (wasH)
            this.emit('notify::maximized-horizontally');
        if (wasV)
            this.emit('notify::maximized-vertically');
    }

    unmake_fullscreen() {
        if (!this._fullscreen)
            return;
        this._fullscreen = false;
        this._queue.push({...this._saved});
        this.emit('notify::fullscreen');
    }

    minimize() {
        if (this.minimized)
            return;
        this.minimized = true;
        this.emit('notify::minimized');
    }

    unminimize() {
        if (!this.minimized)
            return;
        this.minimized = false;
        this.emit('notify::minimized');
    }

    // Like Mutter: activating a minimized window unminimizes it first.
    activate(_time) {
        this.unminimize();
        this.emit('focus');
    }

    change_workspace(ws) {
        this._workspace = ws;
        this.emit('workspace-changed');
    }

    // The compositor acks one pending configure, oldest first.
    flush() {
        if (this._queue.length === 0)
            return false;
        this._setRect(this._queue.shift());
        return true;
    }

    // The user drags: geometry changes immediately, as during a grab op.
    userSetRect(rect) {
        this._setRect(rect);
    }

    // Like Mutter: position/size signals fire before meta_window_update_monitor.
    _setRect(next) {
        const prev = this.rect;
        this.rect = {...next};
        if (prev.x !== next.x || prev.y !== next.y)
            this.emit('position-changed');
        if (prev.width !== next.width || prev.height !== next.height)
            this.emit('size-changed');
        this._monitor = monitorForRect(this.rect);
    }
}

export function flushAll(windows) {
    let any;
    do {
        any = false;
        for (const w of windows)
            any = w.flush() || any;
    } while (any);
}
