import {Group} from '../window-merge@berk-karaal/group.js';
import {fillRect, halfRect} from '../window-merge@berk-karaal/layout.js';
import {FakeWindow, WORK_AREA, WORK_AREA_2, WORK_AREA_3, flushAll} from './fakeMutter.js';

globalThis.global = {get_current_time: () => 0};

let failed = 0;
function check(name, ok, detail = '') {
    if (ok) print(`ok   ${name}`);
    else { failed++; print(`FAIL ${name} ${detail}`); }
}
const same = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const R = (x, y, width, height) => ({x, y, width, height});
const shown = [];
const wm = {
    hide: w => w.minimize(),
    show: w => { shown.push([w, w.minimized]); w.unminimize(); },
    maximize: w => w.maximize(),
    unmaximize: w => w.unmaximize(),
    unfullscreen: w => w.unmake_fullscreen(),
};
const makeGroup = (windows, focused = windows[0]) =>
    new Group('code.desktop', windows, focused, () => {}, wm);

// 1. Merging shows the focused window at its frame and hides the rest.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600));
    const b = new FakeWindow('b', R(300, 300, 500, 400));
    const c = new FakeWindow('c', R(500, 500, 400, 300));
    const group = makeGroup([a, b, c]);
    flushAll([a, b, c]);
    check('merge: active stays visible and untouched', !a.minimized && a.requests.length === 0);
    check('merge: followers are hidden', b.minimized && c.minimized);
    check('merge: followers are not resized while hidden', b.requests.length === 0 && c.requests.length === 0);
    group.destroy();
}

// 2. Merging maximized windows un-maximizes the active one into the fill frame.
{
    const a = new FakeWindow('a', R(10, 60, 800, 600), {maximized: true});
    const b = new FakeWindow('b', R(30, 90, 700, 500), {maximized: true});
    const group = makeGroup([a, b]);
    flushAll([a, b]);
    const want = fillRect(WORK_AREA);
    check('maximized merge: active fills below the strip', !a.is_maximized() && same(a.rect, want),
        JSON.stringify(a.rect));
    check('maximized merge: frame is the fill rect', same(group.frame, want));
    group.destroy();
}

// 3. Dragging the active window never touches the hidden followers.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600));
    const b = new FakeWindow('b', R(300, 300, 500, 400));
    const group = makeGroup([a, b]);
    a.userSetRect(R(100, 100, 820, 600));
    a.userSetRect(R(380, 300, 860, 600));
    check('drag: follower gets no requests', b.requests.length === 0);
    check('drag: frame follows the active window', same(group.frame, a.rect));
    group.destroy();
}

// 4. Activating a hidden tab shows it exactly once at the current frame and hides the old one.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600));
    const b = new FakeWindow('b', R(0, 62, 1920, 1018), {maximized: true});
    const group = makeGroup([a, b]);
    a.userSetRect(R(380, 300, 860, 600));
    shown.length = 0;
    group.activate(b);
    flushAll([a, b]);
    check('switch: show hook runs while the tab is still minimized',
        shown.some(([w, wasMinimized]) => w === b && wasMinimized), JSON.stringify(shown.map(([w, m]) => [w.name, m])));
    check('switch: new tab shown and un-maximized', !b.minimized && !b.is_maximized());
    check('switch: new tab placed at the frame once', b.requests.length === 1 && same(b.rect, a.rect),
        JSON.stringify([b.requests, b.rect, a.rect]));
    check('switch: old tab hidden', a.minimized);
    check('switch: active updated', group.active === b);
    group.destroy();
}

// 5. Closing the active tab reveals its neighbour.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600));
    const b = new FakeWindow('b', R(300, 300, 500, 400));
    const c = new FakeWindow('c', R(500, 500, 400, 300));
    const group = makeGroup([b, a, c], a);
    a.emit('unmanaged');
    flushAll([b, c]);
    check('close active: next tab becomes active and visible', group.active === c && !c.minimized && same(c.rect, group.frame),
        JSON.stringify([group.active?.name, c.rect, group.frame]));
    check('close active: other tab stays hidden', b.minimized);
    group.destroy();
}

// 6. Detaching and dissolving leave every window visible and disconnected.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600));
    const b = new FakeWindow('b', R(300, 300, 500, 400));
    const c = new FakeWindow('c', R(500, 500, 400, 300));
    const group = makeGroup([a, b, c]);
    group.remove(b);
    check('detach: removed window is visible', !b.minimized && !group.contains(b));
    group.destroy();
    check('destroy: all visible', !a.minimized && !c.minimized);
    check('destroy: no handlers left', a.handlerCount() + b.handlerCount() + c.handlerCount() === 0);
}

// 7. Edge tiling (Super+Left / Super+Right) snaps to each half below the strip and toggles back.
{
    const orig = R(200, 150, 1000, 700);
    const a = new FakeWindow('a', orig);
    const b = new FakeWindow('b', R(300, 200, 800, 600));
    const group = makeGroup([a, b]);
    flushAll([a, b]);

    a.tile('left');
    flushAll([a, b]);
    const leftWant = halfRect(WORK_AREA, 'left');
    check('edge tile left: snaps to left half below strip',
        !a.maximized_vertically && same(a.rect, leftWant) && same(group.frame, leftWant),
        JSON.stringify([a.rect, group.frame, leftWant]));

    a.tile('right');
    flushAll([a, b]);
    const rightWant = halfRect(WORK_AREA, 'right');
    check('edge tile right from left: snaps to right half below strip',
        !a.maximized_vertically && same(a.rect, rightWant) && same(group.frame, rightWant),
        JSON.stringify([a.rect, group.frame, rightWant]));

    a.tile('right');
    flushAll([a, b]);
    check('edge tile right again: restores floating frame',
        same(a.rect, orig) && same(group.frame, orig),
        JSON.stringify([a.rect, group.frame, orig]));

    group.destroy();
}

// 8. Maximize (Super+Up) fills below the strip and restore (Super+Down) returns to floating.
{
    const orig = R(200, 150, 1000, 700);
    const a = new FakeWindow('a', orig);
    const b = new FakeWindow('b', R(300, 200, 800, 600));
    const group = makeGroup([a, b]);
    flushAll([a, b]);

    a.maximize();
    flushAll([a, b]);
    const fullWant = fillRect(WORK_AREA);
    check('maximize: fills work area below strip',
        !a.is_maximized() && same(a.rect, fullWant) && same(group.frame, fullWant),
        JSON.stringify([a.rect, group.frame]));

    const restored = group.restore(a);
    flushAll([a, b]);
    check('restore: returns to previous floating frame',
        restored && same(a.rect, orig) && same(group.frame, orig),
        JSON.stringify([restored, a.rect, group.frame, orig]));

    group.destroy();
}

// 9. Merging an already half-tiled window preserves its half-tiled side below the strip.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600), {tiled: 'left'});
    const b = new FakeWindow('b', R(300, 200, 800, 600));
    const group = makeGroup([a, b]);
    flushAll([a, b]);
    const leftWant = halfRect(WORK_AREA, 'left');
    check('tiled merge: preserves left half below strip',
        !a.maximized_vertically && same(a.rect, leftWant) && same(group.frame, leftWant),
        JSON.stringify([a.rect, group.frame, leftWant]));
    group.destroy();
}

// 10. Moving a maximized, half-tiled, or floating group to another monitor fits cleanly.
{
    const a = new FakeWindow('a', R(200, 150, 1000, 700), {maximized: true});
    const b = new FakeWindow('b', R(300, 200, 800, 600));
    const group = makeGroup([a, b]);
    flushAll([a, b]);

    // Move maximized 1920x1018 group to narrower portrait monitor (1080x1920).
    group.moveToMonitor(a, a.get_work_area_for_monitor(1));
    flushAll([a, b]);
    const wantMon2Full = fillRect(WORK_AREA_2);
    check('move monitor (maximized -> narrow portrait): fills monitor 2 below strip',
        same(a.rect, wantMon2Full) && same(group.frame, wantMon2Full) && a.get_monitor() === 1,
        JSON.stringify([a.rect, group.frame, a.get_monitor(), wantMon2Full]));

    // Switching tabs on the new monitor keeps the new monitor's fill frame.
    group.activate(b);
    flushAll([a, b]);
    check('switch tab after monitor move: stays filled on monitor 2',
        same(b.rect, wantMon2Full) && same(group.frame, wantMon2Full),
        JSON.stringify([b.rect, group.frame]));

    // Move to lower monitor (higher y) and back up to monitor 0 (lower y).
    group.moveToMonitor(b, b.get_work_area_for_monitor(2));
    flushAll([a, b]);
    const wantMon3Full = fillRect(WORK_AREA_3);
    check('move monitor (down to lower monitor): fills monitor 3 below strip',
        same(b.rect, wantMon3Full) && same(group.frame, wantMon3Full),
        JSON.stringify([b.rect, group.frame, wantMon3Full]));

    group.moveToMonitor(b, b.get_work_area_for_monitor(0));
    flushAll([a, b]);
    const wantMon0Full = fillRect(WORK_AREA);
    check('move monitor (up to higher monitor): fills monitor 0 without stale y clamp',
        same(b.rect, wantMon0Full) && same(group.frame, wantMon0Full),
        JSON.stringify([b.rect, group.frame, wantMon0Full]));

    // Half-tiled moves preserve side across monitors.
    b.tile('left');
    flushAll([a, b]);
    group.moveToMonitor(b, b.get_work_area_for_monitor(1));
    flushAll([a, b]);
    const wantMon2Left = halfRect(WORK_AREA_2, 'left');
    check('move monitor (half-tiled): re-tiles left half on monitor 2 below strip',
        same(b.rect, wantMon2Left) && same(group.frame, wantMon2Left),
        JSON.stringify([b.rect, group.frame, wantMon2Left]));

    // Restoring after moving monitors stays inside the current monitor.
    const restored = group.restore(b);
    flushAll([a, b]);
    check('restore after monitor move: stays inside monitor 2',
        restored && b.rect.x >= WORK_AREA_2.x && b.rect.x + b.rect.width <= WORK_AREA_2.x + WORK_AREA_2.width,
        JSON.stringify([restored, b.rect]));

    group.destroy();
}

// 11. Moving an oversized floating group to a narrower monitor shrinks it to fit.
{
    const a = new FakeWindow('a', R(100, 100, 1600, 900));
    const b = new FakeWindow('b', R(200, 200, 800, 600));
    const group = makeGroup([a, b]);
    flushAll([a, b]);

    group.moveToMonitor(a, a.get_work_area_for_monitor(1));
    flushAll([a, b]);
    check('move monitor (floating oversized): fits inside narrower monitor 2',
        a.rect.x >= WORK_AREA_2.x &&
        a.rect.x + a.rect.width <= WORK_AREA_2.x + WORK_AREA_2.width &&
        a.rect.y >= WORK_AREA_2.y + 30 &&
        a.rect.width === WORK_AREA_2.width,
        JSON.stringify(a.rect));

    group.destroy();
}

// 12. Dissolving a maximized or half-tiled group reclaims the top strip band without intermediate jumps.
{
    const a = new FakeWindow('a', R(100, 100, 800, 600), {maximized: true});
    const b = new FakeWindow('b', R(200, 200, 800, 600), {maximized: true});
    const group = makeGroup([a, b]);
    flushAll([a, b]);

    // Closing the active tab dissolves down to b without resizing b to the 30px-gap frame first.
    a.emit('unmanaged');
    group.destroy();
    flushAll([b]);
    check('dissolve (maximized): remaining window re-maximizes with no top gap or intermediate resize',
        !b.minimized && b.is_maximized() && same(b.rect, WORK_AREA) && b.requests.length === 0,
        JSON.stringify([b.minimized, b.is_maximized(), b.rect, b.requests]));

    const e = new FakeWindow('e', R(100, 100, 800, 600), {maximized: true});
    const f = new FakeWindow('f', R(200, 200, 800, 600));
    const mixedGroup = makeGroup([e, f]);
    flushAll([e, f]);
    e.emit('unmanaged');
    mixedGroup.destroy();
    flushAll([f]);
    check('dissolve (maximized over floating follower): maximizes directly without intermediate resize',
        !f.minimized && f.is_maximized() && same(f.rect, WORK_AREA) && f.requests.length === 0,
        JSON.stringify([f.minimized, f.is_maximized(), f.rect, f.requests]));

    const c = new FakeWindow('c', R(100, 100, 800, 600), {tiled: 'left'});
    const d = new FakeWindow('d', R(200, 200, 800, 600));
    const tiledGroup = makeGroup([c, d]);
    flushAll([c, d]);
    c.emit('unmanaged');
    tiledGroup.destroy();
    flushAll([d]);
    const wantLeftFull = {x: WORK_AREA.x, y: WORK_AREA.y, width: Math.floor(WORK_AREA.width / 2), height: WORK_AREA.height};
    check('dissolve (half-tiled): remaining window reclaims top strip band in a single resize',
        !d.minimized && same(d.rect, wantLeftFull) && d.requests.length === 1,
        JSON.stringify([d.minimized, d.rect, d.requests, wantLeftFull]));
}

if (failed) { print(`${failed} failed`); imports.system.exit(1); }
print('all passed');
