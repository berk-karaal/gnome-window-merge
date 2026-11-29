import {
    STRIP_HEIGHT,
    stripRect,
    slotIndex,
    fillRect,
    halfRect,
    clampFrame,
    fitToWorkArea,
    detectTileSide,
    inferSnapState,
} from '../window-merge@berk-karaal/layout.js';

let failed = 0;
function eq(name, got, want) {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g === w) print(`ok   ${name}`);
    else { failed++; print(`FAIL ${name}: got ${g}, want ${w}`); }
}

const WA = {x: 0, y: 32, width: 1920, height: 1048};
const WA2 = {x: 1920, y: 0, width: 2560, height: 1440};

eq('stripRect sits above frame', stripRect({x: 100, y: 200, width: 640, height: 480}),
    {x: 100, y: 200 - STRIP_HEIGHT, width: 640, height: STRIP_HEIGHT});

eq('slotIndex first', slotIndex(105, 100, 400, 4), 0);
eq('slotIndex middle', slotIndex(250, 100, 400, 4), 1);
eq('slotIndex last', slotIndex(499, 100, 400, 4), 3);
eq('slotIndex clamps left', slotIndex(10, 100, 400, 4), 0);
eq('slotIndex clamps right', slotIndex(900, 100, 400, 4), 3);

eq('fillRect reserves strip', fillRect(WA),
    {x: 0, y: 32 + STRIP_HEIGHT, width: 1920, height: 1048 - STRIP_HEIGHT});

eq('halfRect left reserves strip', halfRect(WA, 'left'),
    {x: 0, y: 32 + STRIP_HEIGHT, width: 960, height: 1048 - STRIP_HEIGHT});
eq('halfRect right reserves strip', halfRect(WA, 'right'),
    {x: 960, y: 32 + STRIP_HEIGHT, width: 960, height: 1048 - STRIP_HEIGHT});

eq('clampFrame leaves room', clampFrame({x: 10, y: 500, width: 600, height: 400}, WA),
    {x: 10, y: 500, width: 600, height: 400});
eq('clampFrame pushes down', clampFrame({x: 10, y: 40, width: 600, height: 400}, WA),
    {x: 10, y: 32 + STRIP_HEIGHT, width: 600, height: 400});

eq('fitToWorkArea keeps frame on same monitor',
    fitToWorkArea({x: 200, y: 150, width: 1000, height: 700}, WA),
    {x: 200, y: 150, width: 1000, height: 700});
eq('fitToWorkArea centers frame moved from another monitor',
    fitToWorkArea({x: 200, y: 150, width: 1000, height: 700}, WA2),
    {x: 1920 + 780, y: 30 + 355, width: 1000, height: 700});

eq('detectTileSide left', detectTileSide({x: 0, y: 32, width: 960, height: 1048}, WA), 'left');
eq('detectTileSide right', detectTileSide({x: 960, y: 32, width: 960, height: 1048}, WA), 'right');
eq('detectTileSide full returns null', detectTileSide({x: 0, y: 32, width: 1920, height: 1048}, WA), null);

eq('inferSnapState full', inferSnapState(fillRect(WA), WA), 'full');
eq('inferSnapState left', inferSnapState(halfRect(WA, 'left'), WA), 'left');
eq('inferSnapState right', inferSnapState(halfRect(WA, 'right'), WA), 'right');
eq('inferSnapState floating', inferSnapState({x: 100, y: 100, width: 800, height: 600}, WA), null);

if (failed) { print(`${failed} failed`); imports.system.exit(1); }
print('all passed');
