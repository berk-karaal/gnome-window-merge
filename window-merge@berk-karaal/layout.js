// SPDX-License-Identifier: GPL-2.0-or-later
export const STRIP_HEIGHT = 30;

export function stripRect(frame) {
    return {x: frame.x, y: frame.y - STRIP_HEIGHT, width: frame.width, height: STRIP_HEIGHT};
}

export function slotIndex(pointerX, stripX, stripWidth, count) {
    const raw = Math.floor((pointerX - stripX) / (stripWidth / count));
    return Math.max(0, Math.min(count - 1, raw));
}

export function fillRect(workArea) {
    return {
        x: workArea.x,
        y: workArea.y + STRIP_HEIGHT,
        width: workArea.width,
        height: workArea.height - STRIP_HEIGHT,
    };
}

export function halfRect(workArea, side) {
    const leftWidth = Math.floor(workArea.width / 2);
    if (side === 'left') {
        return {
            x: workArea.x,
            y: workArea.y + STRIP_HEIGHT,
            width: leftWidth,
            height: workArea.height - STRIP_HEIGHT,
        };
    }
    return {
        x: workArea.x + leftWidth,
        y: workArea.y + STRIP_HEIGHT,
        width: workArea.width - leftWidth,
        height: workArea.height - STRIP_HEIGHT,
    };
}

export function defaultRestoreRect(workArea) {
    const width = Math.round(workArea.width * 0.75);
    const height = Math.round((workArea.height - STRIP_HEIGHT) * 0.8);
    const x = workArea.x + Math.round((workArea.width - width) / 2);
    const y = workArea.y + STRIP_HEIGHT + Math.round((workArea.height - STRIP_HEIGHT - height) / 2);
    return {x, y, width, height};
}

export function clampFrame(frame, workArea) {
    const minY = workArea.y + STRIP_HEIGHT;
    return {...frame, y: Math.max(frame.y, minY)};
}

export function fitToWorkArea(frame, workArea) {
    const minY = workArea.y + STRIP_HEIGHT;
    const maxH = Math.max(100, workArea.height - STRIP_HEIGHT);
    const width = Math.min(frame.width, workArea.width);
    const height = Math.min(frame.height, maxH);
    const cx = frame.x + frame.width / 2;
    const cy = frame.y + frame.height / 2;
    const onMonitor = cx >= workArea.x && cx <= workArea.x + workArea.width &&
        cy >= workArea.y && cy <= workArea.y + workArea.height;
    if (onMonitor) {
        const x = Math.max(workArea.x, Math.min(frame.x, workArea.x + workArea.width - width));
        const y = Math.max(minY, Math.min(frame.y, workArea.y + workArea.height - height));
        return {x, y, width, height};
    }
    return {
        x: workArea.x + Math.round((workArea.width - width) / 2),
        y: minY + Math.round((maxH - height) / 2),
        width,
        height,
    };
}

export function detectTileSide(rect, workArea) {
    if (rect.width > workArea.width * 0.75)
        return null;
    const tol = 24;
    const distLeft = Math.abs(rect.x - workArea.x);
    const distRight = Math.abs((rect.x + rect.width) - (workArea.x + workArea.width));
    if (distLeft <= tol && distLeft <= distRight)
        return 'left';
    if (distRight <= tol && distRight < distLeft)
        return 'right';
    const halfWidth = Math.floor(workArea.width / 2);
    if (Math.abs(rect.width - halfWidth) <= 64) {
        const center = rect.x + rect.width / 2;
        const mid = workArea.x + workArea.width / 2;
        return center < mid ? 'left' : 'right';
    }
    return null;
}

export function inferSnapState(frame, workArea) {
    const tol = 8;
    const near = (a, b) =>
        Math.abs(a.x - b.x) <= tol &&
        Math.abs(a.y - b.y) <= tol &&
        Math.abs(a.width - b.width) <= tol &&
        Math.abs(a.height - b.height) <= tol;
    if (near(frame, fillRect(workArea)))
        return 'full';
    if (near(frame, halfRect(workArea, 'left')))
        return 'left';
    if (near(frame, halfRect(workArea, 'right')))
        return 'right';
    return null;
}
