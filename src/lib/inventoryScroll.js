function finiteNumber(value, fallback = 0) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

export function getScrollKeyTarget({ key, scrollTop, clientHeight, scrollHeight, shiftKey = false, modelMaximumTop = null }) {
  const currentTop = Math.max(0, finiteNumber(scrollTop));
  const viewportHeight = Math.max(0, finiteNumber(clientHeight));
  const domMaximumTop = Math.max(0, finiteNumber(scrollHeight) - viewportHeight);
  const maximumTop = key === 'End' && modelMaximumTop !== null && Number.isFinite(Number(modelMaximumTop))
    ? Math.max(0, finiteNumber(modelMaximumTop))
    : domMaximumTop;

  let target;
  switch (key) {
    case 'Home':
      target = 0;
      break;
    case 'End':
      target = maximumTop;
      break;
    case 'PageUp':
      target = currentTop - viewportHeight;
      break;
    case 'PageDown':
      target = currentTop + viewportHeight;
      break;
    case ' ':
    case 'Spacebar':
      target = currentTop + (shiftKey ? -viewportHeight : viewportHeight);
      break;
    default:
      return null;
  }

  return Math.min(maximumTop, Math.max(0, target));
}

export function getVirtualScrollMaximum({ rowCount, rowStride, bottomPadding = 0, rootHeight = null, rootOffset = 0, clientHeight }) {
  const measuredRootHeight = rootHeight === null
    ? getVirtualRootHeight({ rowCount, rowStride, bottomPadding })
    : Math.max(0, finiteNumber(rootHeight));
  return Math.max(0, finiteNumber(rootOffset) + measuredRootHeight - Math.max(0, finiteNumber(clientHeight)));
}

export function getGridColumnCount({ containerWidth, minCardWidth, gap = 0 }) {
  const width = Math.max(0, finiteNumber(containerWidth));
  const minimum = Math.max(1, finiteNumber(minCardWidth, 1));
  const columnGap = Math.max(0, finiteNumber(gap));
  return Math.max(1, Math.floor((width + columnGap) / (minimum + columnGap)));
}

export function getVirtualScrollModel({ itemCount, columns, rowStride, rowStrides = null, bottomPadding = 0 }) {
  const items = Math.max(0, Math.floor(finiteNumber(itemCount)));
  const columnCount = Math.max(1, Math.floor(finiteNumber(columns, 1)));
  const rowCount = Math.ceil(items / columnCount);
  const rowOffsets = [0];
  for (let row = 0; row < rowCount; row += 1) {
    const measured = rowStrides?.get(row);
    rowOffsets.push(rowOffsets[row] + Math.max(1, finiteNumber(measured, finiteNumber(rowStride))));
  }
  const rootHeight = rowStrides
    ? rowOffsets[rowCount] + (rowCount ? Math.max(0, finiteNumber(bottomPadding)) : 0)
    : getVirtualRootHeight({ rowCount, rowStride, bottomPadding });
  return {
    itemCount: items,
    columns: columnCount,
    rowCount,
    rowStride: Math.max(0, finiteNumber(rowStride)),
    bottomPadding: Math.max(0, finiteNumber(bottomPadding)),
    rootHeight,
    rowOffsets,
  };
}

export function getVirtualRowAtOffset({ rowOffsets }, scrollTop) {
  let low = 0;
  let high = Math.max(0, rowOffsets.length - 2);
  const top = Math.max(0, finiteNumber(scrollTop));
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (rowOffsets[middle] <= top) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function getVirtualRowWindow(model, { scrollTop, viewportHeight, overscan = 0 }) {
  const firstRow = Math.max(0, getVirtualRowAtOffset(model, scrollTop) - overscan);
  const lastRow = Math.min(model.rowCount,
    getVirtualRowAtOffset(model, finiteNumber(scrollTop) + Math.max(0, finiteNumber(viewportHeight))) + 1 + overscan);
  return { firstRow, lastRow, top: model.rowOffsets[firstRow] };
}

export function shouldRestoreInventoryAnchor({ firstItemIndex, offset = 0, atEnd = false }) {
  return atEnd || firstItemIndex > 0 || offset > 0;
}

export function getAnchoredScrollTop(model, { firstItemIndex, offset = 0, atEnd = false, viewportHeight }) {
  if (atEnd) return Math.max(0, model.rootHeight - Math.max(0, finiteNumber(viewportHeight)));
  const row = Math.min(Math.max(0, model.rowCount - 1), Math.floor(Math.max(0, firstItemIndex) / model.columns));
  const rowTop = getScrollTopForFirstItem({ ...model, firstItemIndex });
  const maximumOffset = Math.max(0, (model.rowOffsets[row + 1] ?? rowTop) - rowTop - 1);
  return rowTop + Math.min(maximumOffset, Math.max(0, finiteNumber(offset)));
}

export function measureInventoryRows(heights, columns, gap) {
  const strides = new Map();
  heights.forEach((height, index) => {
    if (height <= 0) return;
    const row = Math.floor(index / columns);
    strides.set(row, Math.max(strides.get(row) ?? 0, height + gap));
  });
  return strides;
}

export function settleScrollJump({ container, getTarget, requestAnimationFrame, maxPasses = 6 }) {
  const schedule = requestAnimationFrame ?? globalThis.requestAnimationFrame;
  const passLimit = Math.max(1, Math.floor(finiteNumber(maxPasses, 6)));

  return new Promise((resolve) => {
    if (!container || typeof container.scrollTo !== 'function' || typeof schedule !== 'function') {
      resolve({ passes: 0, target: 0, scrollTop: 0, scrollHeight: 0 });
      return;
    }

    let passes = 0;
    let previous = null;
    let lastTarget = 0;

    const runPass = () => {
      const dimensions = {
        scrollTop: finiteNumber(container.scrollTop),
        clientHeight: Math.max(0, finiteNumber(container.clientHeight)),
        scrollHeight: Math.max(0, finiteNumber(container.scrollHeight)),
        pass: passes,
      };
      lastTarget = Math.max(0, finiteNumber(getTarget(dimensions)));
      container.scrollTo({ top: lastTarget, behavior: 'auto' });
      passes += 1;

      schedule(() => {
        const snapshot = {
          scrollTop: finiteNumber(container.scrollTop),
          scrollHeight: Math.max(0, finiteNumber(container.scrollHeight)),
        };
        const stableFramePair = previous !== null &&
          previous.scrollTop === snapshot.scrollTop &&
          previous.scrollHeight === snapshot.scrollHeight;
        previous = snapshot;

        if (stableFramePair || passes >= passLimit) {
          resolve({ ...snapshot, passes, target: lastTarget });
          return;
        }
        runPass();
      });
    };

    runPass();
  });
}

export function getMeasuredRowStride(measuredCardHeight, rowGap, fallback) {
  const fallbackStride = Math.max(0, finiteNumber(fallback));
  const cardHeight = finiteNumber(measuredCardHeight, 0);
  if (cardHeight <= 0) return fallbackStride;
  return cardHeight + Math.max(0, finiteNumber(rowGap, 0));
}

export function getScrollTopForFirstItem({ firstItemIndex, columns, rowStride, rowOffsets }) {
  const itemIndex = Math.max(0, Math.floor(finiteNumber(firstItemIndex)));
  const columnCount = Math.max(1, Math.floor(finiteNumber(columns, 1)));
  const row = Math.floor(itemIndex / columnCount);
  return rowOffsets?.[Math.min(row, rowOffsets.length - 1)] ?? row * Math.max(0, finiteNumber(rowStride));
}

export function getVirtualRootHeight({ rowCount, rowStride, bottomPadding = 0 }) {
  const rows = Math.max(0, Math.floor(finiteNumber(rowCount)));
  if (rows === 0) return 0;
  return rows * Math.max(0, finiteNumber(rowStride)) + Math.max(0, finiteNumber(bottomPadding));
}
