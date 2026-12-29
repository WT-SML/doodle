import osd from 'openseadragon';
export { default as OpenSeadragon } from 'openseadragon';

/**
 * Rearranges items so that all items in the [left, k] are the smallest.
 * The k-th element will have the (k - left + 1)-th smallest value in [left, right].
 *
 * @template T
 * @param {T[]} arr the array to partially sort (in place)
 * @param {number} k middle index for partial sorting (as defined above)
 * @param {number} [left=0] left index of the range to sort
 * @param {number} [right=arr.length-1] right index
 * @param {(a: T, b: T) => number} [compare = (a, b) => a - b] compare function
 */
function quickselect(arr, k, left = 0, right = arr.length - 1, compare = defaultCompare) {

    while (right > left) {
        if (right - left > 600) {
            const n = right - left + 1;
            const m = k - left + 1;
            const z = Math.log(n);
            const s = 0.5 * Math.exp(2 * z / 3);
            const sd = 0.5 * Math.sqrt(z * s * (n - s) / n) * (m - n / 2 < 0 ? -1 : 1);
            const newLeft = Math.max(left, Math.floor(k - m * s / n + sd));
            const newRight = Math.min(right, Math.floor(k + (n - m) * s / n + sd));
            quickselect(arr, k, newLeft, newRight, compare);
        }

        const t = arr[k];
        let i = left;
        /** @type {number} */
        let j = right;

        swap(arr, left, k);
        if (compare(arr[right], t) > 0) swap(arr, left, right);

        while (i < j) {
            swap(arr, i, j);
            i++;
            j--;
            while (compare(arr[i], t) < 0) i++;
            while (compare(arr[j], t) > 0) j--;
        }

        if (compare(arr[left], t) === 0) swap(arr, left, j);
        else {
            j++;
            swap(arr, j, right);
        }

        if (j <= k) left = j + 1;
        if (k <= j) right = j - 1;
    }
}

/**
 * @template T
 * @param {T[]} arr
 * @param {number} i
 * @param {number} j
 */
function swap(arr, i, j) {
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
}

/**
 * @template T
 * @param {T} a
 * @param {T} b
 * @returns {number}
 */
function defaultCompare(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

class RBush {
    constructor(maxEntries = 9) {
        // max entries in a node is 9 by default; min node fill is 40% for best performance
        this._maxEntries = Math.max(4, maxEntries);
        this._minEntries = Math.max(2, Math.ceil(this._maxEntries * 0.4));
        this.clear();
    }

    all() {
        return this._all(this.data, []);
    }

    search(bbox) {
        let node = this.data;
        const result = [];

        if (!intersects(bbox, node)) return result;

        const toBBox = this.toBBox;
        const nodesToSearch = [];

        while (node) {
            for (let i = 0; i < node.children.length; i++) {
                const child = node.children[i];
                const childBBox = node.leaf ? toBBox(child) : child;

                if (intersects(bbox, childBBox)) {
                    if (node.leaf) result.push(child);
                    else if (contains(bbox, childBBox)) this._all(child, result);
                    else nodesToSearch.push(child);
                }
            }
            node = nodesToSearch.pop();
        }

        return result;
    }

    collides(bbox) {
        let node = this.data;

        if (!intersects(bbox, node)) return false;

        const nodesToSearch = [];
        while (node) {
            for (let i = 0; i < node.children.length; i++) {
                const child = node.children[i];
                const childBBox = node.leaf ? this.toBBox(child) : child;

                if (intersects(bbox, childBBox)) {
                    if (node.leaf || contains(bbox, childBBox)) return true;
                    nodesToSearch.push(child);
                }
            }
            node = nodesToSearch.pop();
        }

        return false;
    }

    load(data) {
        if (!(data && data.length)) return this;

        if (data.length < this._minEntries) {
            for (let i = 0; i < data.length; i++) {
                this.insert(data[i]);
            }
            return this;
        }

        // recursively build the tree with the given data from scratch using OMT algorithm
        let node = this._build(data.slice(), 0, data.length - 1, 0);

        if (!this.data.children.length) {
            // save as is if tree is empty
            this.data = node;

        } else if (this.data.height === node.height) {
            // split root if trees have the same height
            this._splitRoot(this.data, node);

        } else {
            if (this.data.height < node.height) {
                // swap trees if inserted one is bigger
                const tmpNode = this.data;
                this.data = node;
                node = tmpNode;
            }

            // insert the small tree into the large tree at appropriate level
            this._insert(node, this.data.height - node.height - 1, true);
        }

        return this;
    }

    insert(item) {
        if (item) this._insert(item, this.data.height - 1);
        return this;
    }

    clear() {
        this.data = createNode([]);
        return this;
    }

    remove(item, equalsFn) {
        if (!item) return this;

        let node = this.data;
        const bbox = this.toBBox(item);
        const path = [];
        const indexes = [];
        let i, parent, goingUp;

        // depth-first iterative tree traversal
        while (node || path.length) {

            if (!node) { // go up
                node = path.pop();
                parent = path[path.length - 1];
                i = indexes.pop();
                goingUp = true;
            }

            if (node.leaf) { // check current node
                const index = findItem(item, node.children, equalsFn);

                if (index !== -1) {
                    // item found, remove the item and condense tree upwards
                    node.children.splice(index, 1);
                    path.push(node);
                    this._condense(path);
                    return this;
                }
            }

            if (!goingUp && !node.leaf && contains(node, bbox)) { // go down
                path.push(node);
                indexes.push(i);
                i = 0;
                parent = node;
                node = node.children[0];

            } else if (parent) { // go right
                i++;
                node = parent.children[i];
                goingUp = false;

            } else node = null; // nothing found
        }

        return this;
    }

    toBBox(item) { return item; }

    compareMinX(a, b) { return a.minX - b.minX; }
    compareMinY(a, b) { return a.minY - b.minY; }

    toJSON() { return this.data; }

    fromJSON(data) {
        this.data = data;
        return this;
    }

    _all(node, result) {
        const nodesToSearch = [];
        while (node) {
            if (node.leaf) result.push(...node.children);
            else nodesToSearch.push(...node.children);

            node = nodesToSearch.pop();
        }
        return result;
    }

    _build(items, left, right, height) {

        const N = right - left + 1;
        let M = this._maxEntries;
        let node;

        if (N <= M) {
            // reached leaf level; return leaf
            node = createNode(items.slice(left, right + 1));
            calcBBox(node, this.toBBox);
            return node;
        }

        if (!height) {
            // target height of the bulk-loaded tree
            height = Math.ceil(Math.log(N) / Math.log(M));

            // target number of root entries to maximize storage utilization
            M = Math.ceil(N / Math.pow(M, height - 1));
        }

        node = createNode([]);
        node.leaf = false;
        node.height = height;

        // split the items into M mostly square tiles

        const N2 = Math.ceil(N / M);
        const N1 = N2 * Math.ceil(Math.sqrt(M));

        multiSelect(items, left, right, N1, this.compareMinX);

        for (let i = left; i <= right; i += N1) {

            const right2 = Math.min(i + N1 - 1, right);

            multiSelect(items, i, right2, N2, this.compareMinY);

            for (let j = i; j <= right2; j += N2) {

                const right3 = Math.min(j + N2 - 1, right2);

                // pack each entry recursively
                node.children.push(this._build(items, j, right3, height - 1));
            }
        }

        calcBBox(node, this.toBBox);

        return node;
    }

    _chooseSubtree(bbox, node, level, path) {
        while (true) {
            path.push(node);

            if (node.leaf || path.length - 1 === level) break;

            let minArea = Infinity;
            let minEnlargement = Infinity;
            let targetNode;

            for (let i = 0; i < node.children.length; i++) {
                const child = node.children[i];
                const area = bboxArea(child);
                const enlargement = enlargedArea(bbox, child) - area;

                // choose entry with the least area enlargement
                if (enlargement < minEnlargement) {
                    minEnlargement = enlargement;
                    minArea = area < minArea ? area : minArea;
                    targetNode = child;

                } else if (enlargement === minEnlargement) {
                    // otherwise choose one with the smallest area
                    if (area < minArea) {
                        minArea = area;
                        targetNode = child;
                    }
                }
            }

            node = targetNode || node.children[0];
        }

        return node;
    }

    _insert(item, level, isNode) {
        const bbox = isNode ? item : this.toBBox(item);
        const insertPath = [];

        // find the best node for accommodating the item, saving all nodes along the path too
        const node = this._chooseSubtree(bbox, this.data, level, insertPath);

        // put the item into the node
        node.children.push(item);
        extend(node, bbox);

        // split on node overflow; propagate upwards if necessary
        while (level >= 0) {
            if (insertPath[level].children.length > this._maxEntries) {
                this._split(insertPath, level);
                level--;
            } else break;
        }

        // adjust bboxes along the insertion path
        this._adjustParentBBoxes(bbox, insertPath, level);
    }

    // split overflowed node into two
    _split(insertPath, level) {
        const node = insertPath[level];
        const M = node.children.length;
        const m = this._minEntries;

        this._chooseSplitAxis(node, m, M);

        const splitIndex = this._chooseSplitIndex(node, m, M);

        const newNode = createNode(node.children.splice(splitIndex, node.children.length - splitIndex));
        newNode.height = node.height;
        newNode.leaf = node.leaf;

        calcBBox(node, this.toBBox);
        calcBBox(newNode, this.toBBox);

        if (level) insertPath[level - 1].children.push(newNode);
        else this._splitRoot(node, newNode);
    }

    _splitRoot(node, newNode) {
        // split root node
        this.data = createNode([node, newNode]);
        this.data.height = node.height + 1;
        this.data.leaf = false;
        calcBBox(this.data, this.toBBox);
    }

    _chooseSplitIndex(node, m, M) {
        let index;
        let minOverlap = Infinity;
        let minArea = Infinity;

        for (let i = m; i <= M - m; i++) {
            const bbox1 = distBBox(node, 0, i, this.toBBox);
            const bbox2 = distBBox(node, i, M, this.toBBox);

            const overlap = intersectionArea(bbox1, bbox2);
            const area = bboxArea(bbox1) + bboxArea(bbox2);

            // choose distribution with minimum overlap
            if (overlap < minOverlap) {
                minOverlap = overlap;
                index = i;

                minArea = area < minArea ? area : minArea;

            } else if (overlap === minOverlap) {
                // otherwise choose distribution with minimum area
                if (area < minArea) {
                    minArea = area;
                    index = i;
                }
            }
        }

        return index || M - m;
    }

    // sorts node children by the best axis for split
    _chooseSplitAxis(node, m, M) {
        const compareMinX = node.leaf ? this.compareMinX : compareNodeMinX;
        const compareMinY = node.leaf ? this.compareMinY : compareNodeMinY;
        const xMargin = this._allDistMargin(node, m, M, compareMinX);
        const yMargin = this._allDistMargin(node, m, M, compareMinY);

        // if total distributions margin value is minimal for x, sort by minX,
        // otherwise it's already sorted by minY
        if (xMargin < yMargin) node.children.sort(compareMinX);
    }

    // total margin of all possible split distributions where each node is at least m full
    _allDistMargin(node, m, M, compare) {
        node.children.sort(compare);

        const toBBox = this.toBBox;
        const leftBBox = distBBox(node, 0, m, toBBox);
        const rightBBox = distBBox(node, M - m, M, toBBox);
        let margin = bboxMargin(leftBBox) + bboxMargin(rightBBox);

        for (let i = m; i < M - m; i++) {
            const child = node.children[i];
            extend(leftBBox, node.leaf ? toBBox(child) : child);
            margin += bboxMargin(leftBBox);
        }

        for (let i = M - m - 1; i >= m; i--) {
            const child = node.children[i];
            extend(rightBBox, node.leaf ? toBBox(child) : child);
            margin += bboxMargin(rightBBox);
        }

        return margin;
    }

    _adjustParentBBoxes(bbox, path, level) {
        // adjust bboxes along the given tree path
        for (let i = level; i >= 0; i--) {
            extend(path[i], bbox);
        }
    }

    _condense(path) {
        // go through the path, removing empty nodes and updating bboxes
        for (let i = path.length - 1, siblings; i >= 0; i--) {
            if (path[i].children.length === 0) {
                if (i > 0) {
                    siblings = path[i - 1].children;
                    siblings.splice(siblings.indexOf(path[i]), 1);

                } else this.clear();

            } else calcBBox(path[i], this.toBBox);
        }
    }
}

function findItem(item, items, equalsFn) {
    if (!equalsFn) return items.indexOf(item);

    for (let i = 0; i < items.length; i++) {
        if (equalsFn(item, items[i])) return i;
    }
    return -1;
}

// calculate node's bbox from bboxes of its children
function calcBBox(node, toBBox) {
    distBBox(node, 0, node.children.length, toBBox, node);
}

// min bounding rectangle of node children from k to p-1
function distBBox(node, k, p, toBBox, destNode) {
    if (!destNode) destNode = createNode(null);
    destNode.minX = Infinity;
    destNode.minY = Infinity;
    destNode.maxX = -Infinity;
    destNode.maxY = -Infinity;

    for (let i = k; i < p; i++) {
        const child = node.children[i];
        extend(destNode, node.leaf ? toBBox(child) : child);
    }

    return destNode;
}

function extend(a, b) {
    a.minX = Math.min(a.minX, b.minX);
    a.minY = Math.min(a.minY, b.minY);
    a.maxX = Math.max(a.maxX, b.maxX);
    a.maxY = Math.max(a.maxY, b.maxY);
    return a;
}

function compareNodeMinX(a, b) { return a.minX - b.minX; }
function compareNodeMinY(a, b) { return a.minY - b.minY; }

function bboxArea(a)   { return (a.maxX - a.minX) * (a.maxY - a.minY); }
function bboxMargin(a) { return (a.maxX - a.minX) + (a.maxY - a.minY); }

function enlargedArea(a, b) {
    return (Math.max(b.maxX, a.maxX) - Math.min(b.minX, a.minX)) *
           (Math.max(b.maxY, a.maxY) - Math.min(b.minY, a.minY));
}

function intersectionArea(a, b) {
    const minX = Math.max(a.minX, b.minX);
    const minY = Math.max(a.minY, b.minY);
    const maxX = Math.min(a.maxX, b.maxX);
    const maxY = Math.min(a.maxY, b.maxY);

    return Math.max(0, maxX - minX) *
           Math.max(0, maxY - minY);
}

function contains(a, b) {
    return a.minX <= b.minX &&
           a.minY <= b.minY &&
           b.maxX <= a.maxX &&
           b.maxY <= a.maxY;
}

function intersects(a, b) {
    return b.minX <= a.maxX &&
           b.minY <= a.maxY &&
           b.maxX >= a.minX &&
           b.maxY >= a.minY;
}

function createNode(children) {
    return {
        children,
        height: 1,
        leaf: true,
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity
    };
}

// sort an array so that items come in groups of n unsorted items, with groups sorted between each other;
// combines selection algorithm with binary divide & conquer approach

function multiSelect(arr, left, right, n, compare) {
    const stack = [left, right];

    while (stack.length) {
        right = stack.pop();
        left = stack.pop();

        if (right - left <= n) continue;

        const mid = left + Math.ceil((right - left) / n / 2) * n;
        quickselect(arr, mid, left, right, compare);

        stack.push(left, mid, mid, right);
    }
}

// Doodle — OSD viewport -> image-pixel -> CSS-pixel camera.
//
// All Doodle coordinates (shape.pos, point cloud positions) are expressed in
// *image pixels* (the same space v1 used: 0..4096 for the local test DZI).
// OSD viewport points are normalised [0,1] over the image, so with a
// non-square image the x/y world steps differ (1/width, 1/height).  We probe
// the viewport at three points and build the affine 2x2 + translation:
//
//     css = M * world + t        (M includes OSD rotation / flip)
//
// A WebGL shader receives M as a column-major mat3; overlay Canvas2D receives
// the same six numbers.
function getImageSize(viewer) {
    const source = viewer?.source;
    if (source && Number.isFinite(source.width) && Number.isFinite(source.height)) {
        return { width: source.width, height: source.height };
    }
    try {
        const item = viewer.world.getItemAt(0);
        const d = item?.source?.dimensions;
        if (d && d.x > 0 && d.y > 0)
            return { width: d.x, height: d.y };
    }
    catch {
        /* OSD not ready yet */
    }
    try {
        const cf = viewer.world.getContentFactor();
        if (cf > 0)
            return { width: cf, height: cf };
    }
    catch {
        /* ignore */
    }
    return { width: 4096, height: 4096 };
}
function getViewSize(viewer) {
    const el = viewer?.canvas;
    if (el && el.clientWidth > 0 && el.clientHeight > 0) {
        return { cssW: el.clientWidth, cssH: el.clientHeight };
    }
    try {
        const s = viewer.viewport.getContainerSize();
        if (s && s.x > 0 && s.y > 0)
            return { cssW: s.x, cssH: s.y };
    }
    catch {
        /* ignore */
    }
    return { cssW: 1280, cssH: 800 };
}
/**
 * Build the world(px)->CSS affine from the live OSD viewport.
 * Returns { m00,m01,m10,m11,tx,ty, scale, flipped, rotation, zoom, osdZoom }.
 *
 * `scale` = CSS px per image pixel along the (uniform) transform.  This is the
 * value v1 exposed as doodle.scale and is what geometry/mouse-handler use.
 */
function cameraFromOsd(viewer, cssW, cssH) {
    const { width, height } = getImageSize(viewer);
    const vp = viewer.viewport;
    let p0, px, py;
    if (viewer.source && vp) {
        p0 = vp.pixelFromPoint(new osd.Point(0, 0), true);
        px = vp.pixelFromPoint(new osd.Point(1 / width, 0), true);
        py = vp.pixelFromPoint(new osd.Point(0, 1 / height), true);
    }
    else {
        // No source yet: fall back to a fit view; replaced on the next OSD event.
        const s = Math.min(cssW / width, cssH / height);
        p0 = { x: (cssW - width * s) / 2, y: (cssH - height * s) / 2 };
        px = { x: p0.x + s, y: p0.y };
        py = { x: p0.x, y: p0.y + s };
    }
    let m00 = px.x - p0.x;
    let m10 = px.y - p0.y;
    let m01 = py.x - p0.x;
    let m11 = py.y - p0.y;
    let tx = p0.x;
    let ty = p0.y;
    const flipped = !!vp?.getFlip?.();
    if (flipped) {
        // OSD applies flip after rotation, mirroring around the container centre.
        m00 = -m00;
        m01 = -m01;
        tx = cssW - tx;
    }
    const scale = Math.hypot(m00, m10) || 1;
    return {
        m00,
        m01,
        m10,
        m11,
        tx,
        ty,
        scale,
        flipped,
        rotation: vp?.getRotation?.(true) ?? 0,
        zoom: vp?.getZoom?.(true) ?? 1,
        width,
        height,
        cssW,
        cssH,
    };
}
function cssToWorld$1(cam, x, y) {
    const dx = x - cam.tx;
    const dy = y - cam.ty;
    const det = cam.m00 * cam.m11 - cam.m01 * cam.m10;
    if (!det)
        return { x: 0, y: 0 };
    return {
        x: (cam.m11 * dx - cam.m01 * dy) / det,
        y: (cam.m00 * dy - cam.m10 * dx) / det,
    };
}
/** Column-major mat3 usable with gl.uniformMatrix3fv(loc, false, arr). */
function cameraToMat3(cam) {
    return new Float32Array([cam.m00, cam.m10, 0, cam.m01, cam.m11, 0, cam.tx, cam.ty, 1]);
}
/** Effective DPR for the overlay canvases (bounded so 3x laptops stay fast). */
function effectiveDpr(maxPixelRatio = 2) {
    const d = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    return Math.max(1, Math.min(d, maxPixelRatio > 0 ? maxPixelRatio : 2));
}

// Small, dependency-free deep clone for the plain-data objects Doodle passes
// around (shapes, anchors, public callback payloads, the demo's OSD config).
// Replaces lodash.cloneDeep, whose CJS default import pulled the whole library
// (~71 KB minified) into the bundle just for this one helper.
const propertyIsEnumerable = Object.prototype.propertyIsEnumerable;
/**
 * Deep-clone arrays, plain objects and common built-ins (Date, RegExp, Map,
 * Set, ArrayBuffer, typed arrays), preserving shared references and cycles.
 * Functions, symbols and primitives are returned as-is. Accessor properties are
 * evaluated and copied as values. Extra own properties attached to built-in
 * instances are not copied (shapes are plain objects/arrays in practice).
 */
function cloneDeep(value) {
    return cloneValue(value, new WeakMap());
}
function cloneValue(value, seen) {
    if (value === null || typeof value !== "object")
        return value;
    const cached = seen.get(value);
    if (cached !== undefined)
        return cached;
    if (Array.isArray(value)) {
        const out = new Array(value.length);
        seen.set(value, out);
        for (let i = 0; i < value.length; i++)
            out[i] = cloneValue(value[i], seen);
        return out;
    }
    if (value instanceof Date) {
        const out = new Date(value.getTime());
        seen.set(value, out);
        return out;
    }
    if (value instanceof RegExp) {
        const out = new RegExp(value.source, value.flags);
        out.lastIndex = value.lastIndex;
        seen.set(value, out);
        return out;
    }
    if (value instanceof Map) {
        // lodash keeps Map keys by reference and clones values; mirror that here.
        const out = new Map();
        seen.set(value, out);
        for (const [key, item] of value)
            out.set(key, cloneValue(item, seen));
        return out;
    }
    if (value instanceof Set) {
        const out = new Set();
        seen.set(value, out);
        for (const item of value)
            out.add(cloneValue(item, seen));
        return out;
    }
    if (ArrayBuffer.isView(value)) {
        let buffer = seen.get(value.buffer);
        if (buffer === undefined) {
            buffer = value.buffer.slice(0);
            seen.set(value.buffer, buffer);
        }
        const out = value instanceof DataView
            ? new DataView(buffer, value.byteOffset, value.byteLength)
            : new value.constructor(buffer, value.byteOffset, value.length);
        seen.set(value, out);
        return out;
    }
    if (value instanceof ArrayBuffer) {
        const out = value.slice(0);
        seen.set(value, out);
        return out;
    }
    const out = Object.create(Object.getPrototypeOf(value));
    seen.set(value, out);
    for (const key of Object.keys(value)) {
        const cloned = cloneValue(value[key], seen);
        // Plain assignment to an own "__proto__" key (e.g. from JSON.parse) would
        // mutate the clone's prototype instead of copying the property.
        if (key === "__proto__") {
            Object.defineProperty(out, key, { value: cloned, enumerable: true, writable: true, configurable: true });
        }
        else {
            out[key] = cloned;
        }
    }
    for (const key of Object.getOwnPropertySymbols(value)) {
        if (propertyIsEnumerable.call(value, key))
            out[key] = cloneValue(value[key], seen);
    }
    return out;
}

const getBounds = (shape, doodle) => {
    const shapeTypeGetBoundsFuncMap = {
        // 矩形
        [doodle.tools.rect]: (shape) => {
            return {
                minX: shape.pos[0],
                minY: shape.pos[1],
                maxX: shape.pos[0] + shape.pos[2],
                maxY: shape.pos[1] + shape.pos[3],
                id: shape.id,
            };
        },
        // 多边形
        [doodle.tools.polygon]: (shape) => {
            return {
                ...getPolygonBounds(shape.pos),
                id: shape.id,
            };
        },
        // 圆
        [doodle.tools.circle]: (shape) => {
            return {
                minX: shape.pos[0] - shape.pos[2],
                minY: shape.pos[1] - shape.pos[2],
                maxX: shape.pos[0] + shape.pos[2],
                maxY: shape.pos[1] + shape.pos[2],
                id: shape.id,
            };
        },
        // 椭圆
        [doodle.tools.ellipse]: (shape) => {
            return {
                minX: shape.pos[0] - shape.pos[2],
                minY: shape.pos[1] - shape.pos[3],
                maxX: shape.pos[0] + shape.pos[2],
                maxY: shape.pos[1] + shape.pos[3],
                id: shape.id,
            };
        },
        // 路径
        [doodle.tools.path]: (shape) => {
            return {
                ...getPolygonBounds(shape.pos),
                id: shape.id,
            };
        },
        // 闭合路径
        [doodle.tools.closed_path]: (shape) => {
            return {
                ...getPolygonBounds(shape.pos),
                id: shape.id,
            };
        },
        // 直线
        [doodle.tools.line]: (shape) => {
            return {
                minX: Math.min(shape.pos[0], shape.pos[2]),
                minY: Math.min(shape.pos[1], shape.pos[3]),
                maxX: Math.max(shape.pos[0], shape.pos[2]),
                maxY: Math.max(shape.pos[1], shape.pos[3]),
                id: shape.id,
            };
        },
        // 箭头直线
        [doodle.tools.arrow_line]: (shape) => {
            return {
                minX: Math.min(shape.pos[0], shape.pos[2]),
                minY: Math.min(shape.pos[1], shape.pos[3]),
                maxX: Math.max(shape.pos[0], shape.pos[2]),
                maxY: Math.max(shape.pos[1], shape.pos[3]),
                id: shape.id,
            };
        },
        // 点
        [doodle.tools.point]: (shape) => {
            return {
                minX: shape.pos[0],
                minY: shape.pos[1],
                maxX: shape.pos[0],
                maxY: shape.pos[1],
                id: shape.id,
            };
        },
    };
    return shapeTypeGetBoundsFuncMap[shape.type](shape);
};
// 获取多边形边界
const getPolygonBounds = (pos) => {
    const xMap = pos.filter((item, i) => i % 2 === 0);
    const yMap = pos.filter((item, i) => i % 2 !== 0);
    return {
        minX: Math.min(...xMap),
        minY: Math.min(...yMap),
        maxX: Math.max(...xMap),
        maxY: Math.max(...yMap),
    };
};

// Standard ray-casting point-in-polygon (PNPOLY). Reads the flat
// [x1, y1, x2, y2, ...] layout directly and closes the ring implicitly, matching
// geometric.pointInPolygon([...pairs]) without allocating pair arrays on every
// mousemove. A trailing unpaired value is kept as an incomplete [x] pair, as
// the v1 groupPairs helper did.
const pointInFlatPolygon = (pos, x, y) => {
    let inside = false;
    const n = Math.ceil(pos.length / 2);
    for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = pos[i * 2];
        const yi = pos[i * 2 + 1];
        const xj = pos[j * 2];
        const yj = pos[j * 2 + 1];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
    }
    return inside;
};
const segmentLength = (x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
};
// 点是否在shape内
const pointInShape = (doodle, point, shape, buffer) => {
    if (!shape) {
        return false;
    }
    const shapeTypePointInShapeFuncMap = {
        // 移动
        [doodle.tools.move]: (point, shape, buffer) => { },
        // 矩形
        [doodle.tools.rect]: (point, shape, buffer) => {
            return (point.x >= shape.pos[0] &&
                point.x <= shape.pos[0] + shape.pos[2] &&
                point.y >= shape.pos[1] &&
                point.y <= shape.pos[1] + shape.pos[3]);
        },
        // 多边形
        [doodle.tools.polygon]: (point, shape, buffer) => {
            return pointInFlatPolygon(shape.pos, point.x, point.y);
        },
        // 圆
        [doodle.tools.circle]: (point, shape, buffer, rotation = 0) => {
            const cos = Math.cos(rotation);
            const sin = Math.sin(rotation);
            const dx = point.x - shape.pos[0];
            const dy = point.y - shape.pos[1];
            const tdx = cos * dx + sin * dy;
            const tdy = sin * dx - cos * dy;
            return ((tdx * tdx) / (shape.pos[2] * shape.pos[2]) +
                (tdy * tdy) / (shape.pos[2] * shape.pos[2]) <=
                1);
        },
        // 椭圆
        [doodle.tools.ellipse]: (point, shape, buffer, rotation = 0) => {
            const cos = Math.cos(rotation);
            const sin = Math.sin(rotation);
            const dx = point.x - shape.pos[0];
            const dy = point.y - shape.pos[1];
            const tdx = cos * dx + sin * dy;
            const tdy = sin * dx - cos * dy;
            return ((tdx * tdx) / (shape.pos[2] * shape.pos[2]) +
                (tdy * tdy) / (shape.pos[3] * shape.pos[3]) <=
                1);
        },
        // 路径
        [doodle.tools.path]: (point, shape, buffer) => {
            return pointInFlatPolygon(shape.pos, point.x, point.y);
        },
        // 闭合路径
        [doodle.tools.closed_path]: (point, shape, buffer) => {
            return pointInFlatPolygon(shape.pos, point.x, point.y);
        },
        // 直线
        [doodle.tools.line]: (point, shape, buffer) => {
            const { x, y } = point;
            const dx = shape.pos[2] - shape.pos[0];
            const dy = shape.pos[3] - shape.pos[1];
            const d = Math.sqrt(dx * dx + dy * dy);
            const cross = Math.abs((x - shape.pos[0]) * dy - (y - shape.pos[1]) * dx);
            const dist = cross / d;
            return dist <= buffer;
        },
        // 箭头直线
        [doodle.tools.arrow_line]: (point, shape, buffer) => {
            const { x, y } = point;
            const dx = shape.pos[2] - shape.pos[0];
            const dy = shape.pos[3] - shape.pos[1];
            const d = Math.sqrt(dx * dx + dy * dy);
            const cross = Math.abs((x - shape.pos[0]) * dy - (y - shape.pos[1]) * dx);
            const dist = cross / d;
            return dist <= buffer;
        },
        // 点
        [doodle.tools.point]: (point, shape, buffer) => { },
    };
    // move/point intentionally return undefined (v1 behaviour); the public
    // signature has always been boolean and all call sites use truthiness.
    return shapeTypePointInShapeFuncMap[shape.type](point, shape, buffer);
};
// 获取shape的面积
const getShapeArea = (doodle, shape) => {
    const shapeTypeGetShapeAreaFuncMap = {
        // 移动
        [doodle.tools.move]: (shape) => { },
        // 矩形
        [doodle.tools.rect]: (shape) => {
            return shape.pos[2] * shape.pos[3];
        },
        // 多边形
        [doodle.tools.polygon]: (shape) => {
            return getPolygonArea(shape.pos);
        },
        // 圆
        [doodle.tools.circle]: (shape) => {
            return shape.pos[2] * shape.pos[2] * Math.PI;
        },
        // 椭圆
        [doodle.tools.ellipse]: (shape) => {
            return shape.pos[2] * shape.pos[3] * Math.PI;
        },
        // 路径
        [doodle.tools.path]: (shape) => {
            return getPolygonArea(shape.pos);
        },
        // 闭合路径
        [doodle.tools.closed_path]: (shape) => {
            return getPolygonArea(shape.pos);
        },
        // 直线
        [doodle.tools.line]: (shape) => {
            return 0;
        },
        // 箭头直线
        [doodle.tools.arrow_line]: (shape) => {
            return 0;
        },
        // 点
        [doodle.tools.point]: (shape) => {
            return -1;
        },
    };
    return shapeTypeGetShapeAreaFuncMap[shape.type](shape);
};
// 获取多边形面积
const getPolygonArea = (pos) => {
    let area = 0;
    const n = pos.length / 2;
    for (let i = 0; i < n; i++) {
        const x1 = pos[2 * i];
        const y1 = pos[2 * i + 1];
        const x2 = pos[2 * ((i + 1) % n)];
        const y2 = pos[2 * ((i + 1) % n) + 1];
        area += x1 * y2 - x2 * y1;
    }
    return Math.abs(area) / 2;
};
// 多边形工具下距离初始点过近
const isPolygonToolToStartPointTooClose = (doodle) => {
    if (!doodle.tempShape) {
        return false;
    }
    if (doodle.tempShape.type !== doodle.tools.polygon) {
        return false;
    }
    return (segmentLength(doodle.tempShape.pos[0], doodle.tempShape.pos[1], doodle.mouse.dx, doodle.mouse.dy) <
        14 / doodle.scale);
};
// Resolve an id to a shape without v1's `doodle.shapes.find` linear scan.
// `doodle._shapeById` is the Map maintained by Doodle (id -> committed shape).
// While editing, `doodle.tempShape` is a clone of a committed shape carrying the
// same id; v1 removed the original from its copied array and appended tempShape,
// so the temp clone must win here too.
// Committed/original shape by id (never the tempShape clone). v1 used
// `doodle.shapes.find(item => item.id === id)` for "originalShape" in
// mouse-handler's commit paths; 2.0 uses the Map when available.
const getCommittedShape = (doodle, id) => {
    const byId = doodle._shapeById;
    if (byId && typeof byId.get === "function") {
        const found = byId.get(id);
        if (found)
            return found;
    }
    // Fallback for facades without a map / stale map: v1 behaviour.
    return doodle.shapes.find((item) => item.id === id);
};
const resolveShape = (doodle, id) => {
    const temp = doodle.tempShape;
    if (temp && temp.id === id && temp.id !== null && temp.id !== undefined)
        return temp;
    return getCommittedShape(doodle, id);
};
// 获取悬浮的shape
const getHoverShape = (doodle) => {
    if (doodle.readonly)
        return null;
    let ret = null;
    if (doodle.mode !== doodle.tools.move) {
        ret = null;
    }
    const scale = doodle.scale;
    const buffer = scale ? doodle.hitRadius / scale : doodle.hitRadius;
    const { dx, dy } = doodle.mouse;
    const mouseBounds = {
        minX: dx - buffer,
        minY: dy - buffer,
        maxX: dx + buffer,
        maxY: dy + buffer,
    };
    // 外接矩形的粗略命中
    const cursoryHitBounds = doodle.bounds.search(mouseBounds);
    // 详细的命中：2.0 用 _shapeById Map 取 shape（v1 为 [...shapes] + shapes.find）
    const detailedHitBounds = cursoryHitBounds.filter((bounds) => {
        const shape = resolveShape(doodle, bounds.id);
        if (shape?.type === doodle.tools.point) {
            return true;
        }
        return pointInShape(doodle, { x: dx, y: dy }, shape, buffer);
    });
    // 返回详细命中中的面积最小的那一个
    if (detailedHitBounds.length) {
        if (detailedHitBounds.length === 1) {
            ret = resolveShape(doodle, detailedHitBounds[0].id);
        }
        detailedHitBounds.sort((a, b) => {
            const shapeA = resolveShape(doodle, a.id);
            const shapeB = resolveShape(doodle, b.id);
            // @ts-ignore
            return getShapeArea(doodle, shapeA) - getShapeArea(doodle, shapeB);
        });
        ret = resolveShape(doodle, detailedHitBounds[0].id);
    }
    // 单个shape只读的控制
    if (ret && ret.readonly) {
        ret = null;
    }
    return ret;
};
// 生成锚点列表
const generateAnchors = (doodle) => {
    let getAnchors = (doodle) => {
        if (!doodle.tempShape) {
            return [];
        }
        if (!doodle.tempShape.id) {
            return [];
        }
        const shapeGetAnchorsFuncMap = {
            // 矩形
            [doodle.tools.rect]: (shape) => {
                return [
                    // 左上
                    { x: shape.pos[0], y: shape.pos[1] },
                    // 右上
                    { x: shape.pos[0] + shape.pos[2], y: shape.pos[1] },
                    // 左下
                    { x: shape.pos[0], y: shape.pos[1] + shape.pos[3] },
                    // 右下
                    {
                        x: shape.pos[0] + shape.pos[2],
                        y: shape.pos[1] + shape.pos[3],
                    },
                ];
            },
            // 多边形
            [doodle.tools.polygon]: (shape) => {
                let ret = [];
                for (let i = 0; i < shape.pos.length; i += 2) {
                    ret.push({
                        x: shape.pos[i],
                        y: shape.pos[i + 1],
                    });
                }
                return ret;
            },
            // 圆
            [doodle.tools.circle]: (shape) => {
                return [
                    {
                        x: shape.pos[0] + shape.pos[2],
                        y: shape.pos[1],
                    },
                ];
            },
            // 椭圆
            [doodle.tools.ellipse]: (shape) => {
                return [
                    {
                        x: shape.pos[0],
                        y: shape.pos[1] - shape.pos[3],
                    },
                    {
                        x: shape.pos[0] + shape.pos[2],
                        y: shape.pos[1],
                    },
                ];
            },
            // 直线
            [doodle.tools.line]: (shape) => {
                return [
                    { x: shape.pos[0], y: shape.pos[1] },
                    { x: shape.pos[2], y: shape.pos[3] },
                ];
            },
            // 箭头直线
            [doodle.tools.arrow_line]: (shape) => {
                return [
                    { x: shape.pos[0], y: shape.pos[1] },
                    { x: shape.pos[2], y: shape.pos[3] },
                ];
            },
        };
        if (shapeGetAnchorsFuncMap[doodle.tempShape.type]) {
            return shapeGetAnchorsFuncMap[doodle.tempShape.type](doodle.tempShape);
        }
        return [];
    };
    doodle.anchors = getAnchors(doodle);
};
// 悬浮的锚点
const getHoverAnchor = (doodle) => {
    if (!doodle.anchors.length) {
        return null;
    }
    for (const v of doodle.anchors) {
        if (segmentLength(v.x, v.y, doodle.mouse.dx, doodle.mouse.dy) <
            (doodle.anchorRadius + 2) / doodle.scale) {
            return v;
        }
    }
    return null;
};

// Doodle edit-layer mouse handlers — adapted from v1 doodle/mouse-handler.js.
//
// Behaviour is kept 1:1 with v1 (10 tools, anchor drag, whole-shape drag,
// polygon double-click / click-start-point close, select/cancel, readonly via
// getHoverShape). 2.0 changes:
//   * uuidv4()  -> doodle._newId()   (numeric, truthy ids)
//   * shapes.find(id) -> doodle._shapeById Map via geometry.getCommittedShape()
//     (getHoverShape uses geometry.resolveShape, which prefers doodle.tempShape)
//   * doodle.generatePoints() is an optional no-op (no point mesh in 2.0)
//   * the v1 module-level drag scratch state now lives on the doodle instance
//     (doodle._editState) so multiple editors/tests do not share it.
//   * long-press release (drag end) in the move tool now COMMITS the edit:
//     v1 left that `else` branch empty, so dragging a shape/anchor only changed
//     tempShape and never fired onUpdate (works for points too).
// 鼠标按下
const handleMouseDown = (doodle) => {
    getMouseHandler(doodle).handleMouseDown();
};
// 鼠标抬起
const handleMouseUp = (doodle) => {
    getMouseHandler(doodle).handleMouseUp();
};
// 鼠标移动
const handleMouseMove = (doodle) => {
    getMouseHandler(doodle).handleMouseMove();
};
// v1 kept the drag scratch state in module scope (shared between all Doodle
// instances). 2.0 stores it on the instance, so multiple editors/tests don't mix.
const getEditState = (doodle) => {
    let st = doodle._editState;
    if (!st) {
        st = doodle._editState = {
            lastMouseDownTimestamp: 0,
            tempCurMousePoint: null,
            tempShape: null,
            tempAnchor: null,
        };
    }
    return st;
};
// 获取鼠标处理器
const getMouseHandler = (doodle) => {
    const st = getEditState(doodle);
    // 工具对应的鼠标处理函数
    const toolsMouseMap = {
        // 移动
        [doodle.tools.move]: {
            // 按下
            handleMouseDown: () => {
                const curMouseDownTimestamp = Date.now();
                st.lastMouseDownTimestamp = curMouseDownTimestamp; // 多边形工具下判断双击完成形状的时间戳
                // 在锚点上按下
                if (doodle.tempShape && doodle.hoverAnchor) {
                    doodle.setPan(false);
                    st.tempCurMousePoint = {
                        x: doodle.mouse.dx,
                        y: doodle.mouse.dy,
                    };
                    st.tempAnchor = cloneDeep(doodle.hoverAnchor);
                    st.tempShape = cloneDeep(doodle.tempShape);
                    return;
                }
                // 在编辑的shape上按下
                if (doodle.tempShape &&
                    doodle.hoverShape &&
                    doodle.tempShape.id === doodle.hoverShape.id) {
                    doodle.setPan(false);
                    st.tempCurMousePoint = {
                        x: doodle.mouse.dx,
                        y: doodle.mouse.dy,
                    };
                    st.tempAnchor = null;
                    st.tempShape = cloneDeep(doodle.tempShape);
                    return;
                }
                st.tempCurMousePoint = null;
                st.tempShape = null;
                st.tempAnchor = null;
                doodle.setPan(true);
            },
            // 抬起
            handleMouseUp: () => {
                const curMouseDownTimestamp = Date.now();
                const diff = curMouseDownTimestamp - st.lastMouseDownTimestamp;
                if (diff < 150) {
                    // 短按
                    // 短按了锚点
                    if (doodle.hoverAnchor) {
                        return;
                    }
                    // 短按了形状
                    if (doodle.hoverShape) {
                        // 当前有编辑中的形状
                        if (doodle.tempShape) {
                            if (doodle.tempShape.id !== doodle.hoverShape.id) {
                                const originalShape = getCommittedShape(doodle, doodle.tempShape.id);
                                if (JSON.stringify(originalShape) !==
                                    JSON.stringify(doodle.tempShape)) {
                                    doodle.conf.onUpdate &&
                                        doodle.conf.onUpdate(cloneDeep(doodle.tempShape));
                                }
                                doodle.tempShape = cloneDeep(doodle.hoverShape);
                                if (doodle.tempShape.type === doodle.tools.point) {
                                    doodle.generatePoints?.();
                                }
                                doodle.conf.onSelect &&
                                    doodle.conf.onSelect(cloneDeep(doodle.tempShape));
                            }
                            // 当前没有编辑中的形状
                        }
                        else {
                            doodle.tempShape = cloneDeep(doodle.hoverShape);
                            if (doodle.tempShape.type === doodle.tools.point) {
                                doodle.generatePoints?.();
                            }
                            doodle.conf.onSelect &&
                                doodle.conf.onSelect(cloneDeep(doodle.tempShape));
                        }
                        return;
                    }
                    // 短按空白区域
                    if (doodle.tempShape) {
                        // 如果有临时shape则触发编辑保存
                        const originalShape = getCommittedShape(doodle, doodle.tempShape.id);
                        const cloneTempShape = cloneDeep(doodle.tempShape);
                        // 修正临时shape的bounds位置
                        doodle.correctionTempShapeBounds(originalShape);
                        // 触发取消选择事件
                        doodle.conf.onCancelSelect &&
                            doodle.conf.onCancelSelect(cloneTempShape);
                        if (JSON.stringify(originalShape) !== JSON.stringify(doodle.tempShape)) {
                            doodle.conf.onUpdate && doodle.conf.onUpdate(cloneTempShape);
                        }
                        doodle.tempShape = null;
                        if (originalShape.type === doodle.tools.point) {
                            doodle.generatePoints?.();
                        }
                    }
                }
                else {
                    // 长按 = 拖拽结束。v1 这里为空（拖动后不落盘）；2.0 补：若当前
                    // tempShape 有 id 且与已提交 shape 不同，回写 onUpdate 并保留选中
                    // （整形状拖动、锚点拖动、point 拖动都走这里）。hoverShape 的重新
                    // 计算与光标由 Doodle wrapper 在 handleMouseUp 之后负责。
                    if (doodle.tempShape && doodle.tempShape.id != null) {
                        const originalShape = getCommittedShape(doodle, doodle.tempShape.id);
                        const cloneTempShape = cloneDeep(doodle.tempShape);
                        if (JSON.stringify(originalShape) !==
                            JSON.stringify(cloneTempShape)) {
                            // 拖动过程中 bounds 已随 tempShape 更新；这里再对齐一次后回写。
                            doodle.correctionTempShapeBounds(doodle.tempShape);
                            doodle.conf.onUpdate && doodle.conf.onUpdate(cloneTempShape);
                        }
                        // 保留 selected/tempShape，并按新几何重算锚点，松开后可继续编辑。
                        generateAnchors(doodle);
                    }
                    st.tempAnchor = null;
                    st.tempShape = null;
                    st.tempCurMousePoint = null;
                }
            },
            // 移动
            handleMouseMove: () => {
                // 在锚点上移动
                if (doodle.tempShape && st.tempAnchor && doodle.mouse.isPressed) {
                    const diff = {
                        x: doodle.mouse.dx - st.tempCurMousePoint.x,
                        y: doodle.mouse.dy - st.tempCurMousePoint.y,
                    };
                    const anchorHandleMoveFuncMap = {
                        // 矩形
                        [doodle.tools.rect]: (shape, cloneShape, tempAnchor, diff) => {
                            // 左上
                            if (tempAnchor.x === cloneShape.pos[0] &&
                                tempAnchor.y === cloneShape.pos[1]) {
                                if (diff.x < cloneShape.pos[2]) {
                                    shape.pos[0] = cloneShape.pos[0] + diff.x;
                                    shape.pos[2] = cloneShape.pos[2] - diff.x;
                                }
                                else {
                                    shape.pos[0] = cloneShape.pos[0] + cloneShape.pos[2];
                                    shape.pos[2] = diff.x - cloneShape.pos[2];
                                }
                                if (diff.y < cloneShape.pos[3]) {
                                    shape.pos[1] = cloneShape.pos[1] + diff.y;
                                    shape.pos[3] = cloneShape.pos[3] - diff.y;
                                }
                                else {
                                    shape.pos[1] = cloneShape.pos[1] + cloneShape.pos[3];
                                    shape.pos[3] = diff.y - cloneShape.pos[3];
                                }
                                return;
                            }
                            // 右上
                            if (tempAnchor.x === cloneShape.pos[0] + cloneShape.pos[2] &&
                                tempAnchor.y === cloneShape.pos[1]) {
                                if (diff.x < -cloneShape.pos[2]) {
                                    shape.pos[0] = cloneShape.pos[0] + cloneShape.pos[2] + diff.x;
                                    shape.pos[2] = -diff.x - cloneShape.pos[2];
                                }
                                else {
                                    shape.pos[2] = cloneShape.pos[2] + diff.x;
                                }
                                if (diff.y > cloneShape.pos[3]) {
                                    shape.pos[1] = cloneShape.pos[1] + cloneShape.pos[3];
                                    shape.pos[3] = diff.y - cloneShape.pos[3];
                                }
                                else {
                                    shape.pos[1] = cloneShape.pos[1] + diff.y;
                                    shape.pos[3] = cloneShape.pos[3] - diff.y;
                                }
                                return;
                            }
                            // 左下
                            if (tempAnchor.x === cloneShape.pos[0] &&
                                tempAnchor.y === cloneShape.pos[1] + cloneShape.pos[3]) {
                                if (diff.x < cloneShape.pos[2]) {
                                    shape.pos[0] = cloneShape.pos[0] + diff.x;
                                    shape.pos[2] = cloneShape.pos[2] - diff.x;
                                }
                                else {
                                    shape.pos[0] = cloneShape.pos[0] + cloneShape.pos[2];
                                    shape.pos[2] = diff.x - cloneShape.pos[2];
                                }
                                if (-diff.y > cloneShape.pos[3]) {
                                    shape.pos[1] = cloneShape.pos[1] + cloneShape.pos[3] + diff.y;
                                    shape.pos[3] = -diff.y - cloneShape.pos[3];
                                }
                                else {
                                    shape.pos[3] = cloneShape.pos[3] + diff.y;
                                }
                            }
                            // 右下
                            if (tempAnchor.x === cloneShape.pos[0] + cloneShape.pos[2] &&
                                tempAnchor.y === cloneShape.pos[1] + cloneShape.pos[3]) {
                                if (diff.x < -cloneShape.pos[2]) {
                                    shape.pos[0] = cloneShape.pos[0] + cloneShape.pos[2] + diff.x;
                                    shape.pos[2] = -diff.x - cloneShape.pos[2];
                                }
                                else {
                                    shape.pos[2] = cloneShape.pos[2] + diff.x;
                                }
                                if (-diff.y > cloneShape.pos[3]) {
                                    shape.pos[1] = cloneShape.pos[1] + cloneShape.pos[3] + diff.y;
                                    shape.pos[3] = -diff.y - cloneShape.pos[3];
                                }
                                else {
                                    shape.pos[3] = cloneShape.pos[3] + diff.y;
                                }
                                return;
                            }
                        },
                        // 多边形
                        [doodle.tools.polygon]: (shape, cloneShape, tempAnchor, diff) => {
                            let targetIndex = 0;
                            for (const _i in cloneShape.pos) {
                                let i = Number(_i);
                                const item = cloneShape.pos[i];
                                const next = cloneShape.pos[i + 1];
                                if (i % 2 === 0 &&
                                    item === tempAnchor.x &&
                                    next === tempAnchor.y) {
                                    targetIndex = Number(i);
                                    break;
                                }
                            }
                            shape.pos[targetIndex] = tempAnchor.x + diff.x;
                            shape.pos[targetIndex + 1] = tempAnchor.y + diff.y;
                        },
                        // 圆
                        [doodle.tools.circle]: (shape, cloneShape, tempAnchor, diff) => {
                            const ret = Math.max(cloneShape.pos[2] + diff.x, 1);
                            shape.pos[2] = ret;
                        },
                        // 椭圆
                        [doodle.tools.ellipse]: (shape, cloneShape, tempAnchor, diff) => {
                            // 上边的点
                            if (tempAnchor.x === cloneShape.pos[0] &&
                                tempAnchor.y === cloneShape.pos[1] - cloneShape.pos[3]) {
                                const ret = Math.max(cloneShape.pos[3] - diff.y, 1);
                                shape.pos[3] = ret;
                                return;
                            }
                            // 右边的点
                            if (tempAnchor.x === cloneShape.pos[0] + cloneShape.pos[2] &&
                                tempAnchor.y === cloneShape.pos[1]) {
                                const ret = Math.max(cloneShape.pos[2] + diff.x, 1);
                                shape.pos[2] = ret;
                                return;
                            }
                        },
                        // 直线
                        [doodle.tools.line]: (shape, cloneShape, tempAnchor, diff) => {
                            // 起始点
                            if (tempAnchor.x === cloneShape.pos[0] &&
                                tempAnchor.y === cloneShape.pos[1]) {
                                shape.pos[0] = cloneShape.pos[0] + diff.x;
                                shape.pos[1] = cloneShape.pos[1] + diff.y;
                                return;
                            }
                            // 结束点
                            if (tempAnchor.x === cloneShape.pos[2] &&
                                tempAnchor.y === cloneShape.pos[3]) {
                                shape.pos[2] = cloneShape.pos[2] + diff.x;
                                shape.pos[3] = cloneShape.pos[3] + diff.y;
                                return;
                            }
                        },
                        // 箭头直线
                        [doodle.tools.arrow_line]: (shape, cloneShape, tempAnchor, diff) => {
                            // 起始点
                            if (tempAnchor.x === cloneShape.pos[0] &&
                                tempAnchor.y === cloneShape.pos[1]) {
                                shape.pos[0] = cloneShape.pos[0] + diff.x;
                                shape.pos[1] = cloneShape.pos[1] + diff.y;
                                return;
                            }
                            // 结束点
                            if (tempAnchor.x === cloneShape.pos[2] &&
                                tempAnchor.y === cloneShape.pos[3]) {
                                shape.pos[2] = cloneShape.pos[2] + diff.x;
                                shape.pos[3] = cloneShape.pos[3] + diff.y;
                                return;
                            }
                        },
                    };
                    anchorHandleMoveFuncMap[doodle.tempShape.type](doodle.tempShape, st.tempShape, st.tempAnchor, diff);
                    // 修正临时shape的bounds位置
                    doodle.correctionTempShapeBounds(doodle.tempShape);
                    return;
                }
                // 在编辑的shape上移动
                if (doodle.tempShape && st.tempShape && doodle.mouse.isPressed) {
                    const diff = {
                        x: doodle.mouse.dx - st.tempCurMousePoint.x,
                        y: doodle.mouse.dy - st.tempCurMousePoint.y,
                    };
                    const shapeHandleMoveFuncMap = {
                        // 矩形
                        [doodle.tools.rect]: (shape, cloneShape, diff) => {
                            shape.pos[0] = cloneShape.pos[0] + diff.x;
                            shape.pos[1] = cloneShape.pos[1] + diff.y;
                        },
                        // 多边形
                        [doodle.tools.polygon]: (shape, cloneShape, diff) => {
                            shape.pos = cloneShape.pos.map((item, i) => {
                                if (i % 2 === 0) {
                                    return item + diff.x;
                                }
                                else {
                                    return item + diff.y;
                                }
                            });
                        },
                        // 圆
                        [doodle.tools.circle]: (shape, cloneShape, diff) => {
                            shape.pos[0] = cloneShape.pos[0] + diff.x;
                            shape.pos[1] = cloneShape.pos[1] + diff.y;
                        },
                        // 椭圆
                        [doodle.tools.ellipse]: (shape, cloneShape, diff) => {
                            shape.pos[0] = cloneShape.pos[0] + diff.x;
                            shape.pos[1] = cloneShape.pos[1] + diff.y;
                        },
                        // 路径
                        [doodle.tools.path]: (shape, cloneShape, diff) => {
                            shape.pos = cloneShape.pos.map((item, i) => {
                                if (i % 2 === 0) {
                                    return item + diff.x;
                                }
                                else {
                                    return item + diff.y;
                                }
                            });
                        },
                        // 闭合路径
                        [doodle.tools.closed_path]: (shape, cloneShape, diff) => {
                            shape.pos = cloneShape.pos.map((item, i) => {
                                if (i % 2 === 0) {
                                    return item + diff.x;
                                }
                                else {
                                    return item + diff.y;
                                }
                            });
                        },
                        // 直线
                        [doodle.tools.line]: (shape, cloneShape, diff) => {
                            shape.pos[0] = cloneShape.pos[0] + diff.x;
                            shape.pos[1] = cloneShape.pos[1] + diff.y;
                            shape.pos[2] = cloneShape.pos[2] + diff.x;
                            shape.pos[3] = cloneShape.pos[3] + diff.y;
                        },
                        // 箭头直线
                        [doodle.tools.arrow_line]: (shape, cloneShape, diff) => {
                            shape.pos[0] = cloneShape.pos[0] + diff.x;
                            shape.pos[1] = cloneShape.pos[1] + diff.y;
                            shape.pos[2] = cloneShape.pos[2] + diff.x;
                            shape.pos[3] = cloneShape.pos[3] + diff.y;
                        },
                        // 点
                        [doodle.tools.point]: (shape, cloneShape, diff) => {
                            shape.pos[0] = cloneShape.pos[0] + diff.x;
                            shape.pos[1] = cloneShape.pos[1] + diff.y;
                        },
                    };
                    shapeHandleMoveFuncMap[doodle.tempShape.type](doodle.tempShape, st.tempShape, diff);
                    // 修正临时shape的bounds位置
                    doodle.correctionTempShapeBounds(doodle.tempShape);
                    return;
                }
            },
        },
        // 矩形
        [doodle.tools.rect]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.rect,
                    pos: [doodle.mouse.dx, doodle.mouse.dy, 0, 0],
                    // 临时变量
                    temp: {
                        start: {
                            x: doodle.mouse.dx,
                            y: doodle.mouse.dy,
                        },
                        end: {
                            x: doodle.mouse.dx,
                            y: doodle.mouse.dy,
                        },
                    },
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (!doodle.tempShape.pos[2] || !doodle.tempShape.pos[3]) {
                    doodle.tempShape = null;
                    return;
                }
                delete doodle.tempShape.temp;
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.temp.end = {
                    x: doodle.mouse.dx,
                    y: doodle.mouse.dy,
                };
                doodle.tempShape.pos[0] = Math.min(doodle.tempShape.temp.end.x, doodle.tempShape.temp.start.x);
                doodle.tempShape.pos[1] = Math.min(doodle.tempShape.temp.end.y, doodle.tempShape.temp.start.y);
                doodle.tempShape.pos[2] = Math.abs(doodle.tempShape.temp.end.x - doodle.tempShape.temp.start.x);
                doodle.tempShape.pos[3] = Math.abs(doodle.tempShape.temp.end.y - doodle.tempShape.temp.start.y);
            },
        },
        // 多边形
        [doodle.tools.polygon]: {
            // 按下
            handleMouseDown: () => {
                const curMouseDownTimestamp = Date.now();
                const diff = curMouseDownTimestamp - st.lastMouseDownTimestamp;
                st.lastMouseDownTimestamp = curMouseDownTimestamp;
                const clickPoint = isPolygonToolToStartPointTooClose(doodle)
                    ? {
                        x: doodle.tempShape.pos[0],
                        y: doodle.tempShape.pos[1],
                    }
                    : {
                        x: doodle.mouse.dx,
                        y: doodle.mouse.dy,
                    };
                const x = clickPoint.x;
                const y = clickPoint.y;
                const initPolygonShape = () => {
                    doodle.tempShape = {
                        id: null,
                        type: doodle.tools.polygon,
                        pos: [x, y, x, y],
                        color: doodle.brushColor,
                    };
                };
                const completeShape = () => {
                    doodle.tempShape.pos.pop();
                    doodle.tempShape.pos.pop();
                    doodle.tempShape.id = doodle._newId();
                    doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                    doodle.tempShape = null;
                };
                const addPoint = () => {
                    for (let _i in doodle.tempShape.pos.slice(0, -2)) {
                        let i = Number(_i);
                        if (i % 2 === 0 &&
                            doodle.tempShape.pos[i] === x &&
                            doodle.tempShape.pos[i + 1] === y) {
                            return;
                        }
                    }
                    doodle.tempShape.pos.push(x);
                    doodle.tempShape.pos.push(y);
                };
                if (doodle.tempShape === null) {
                    initPolygonShape();
                }
                else {
                    // 如果离初始点靠的太近 直接完成
                    if (doodle.tempShape.pos.length > 6 &&
                        isPolygonToolToStartPointTooClose(doodle)) {
                        completeShape();
                    }
                    else {
                        addPoint();
                    }
                }
                if (diff < 300) {
                    st.lastMouseDownTimestamp = 0;
                    if (doodle.tempShape === null) {
                        return;
                    }
                    if (doodle.tempShape.pos.length > 6) {
                        completeShape();
                    }
                }
            },
            // 抬起
            handleMouseUp: () => { },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (isPolygonToolToStartPointTooClose(doodle)) {
                    doodle.tempShape.pos[doodle.tempShape.pos.length - 1] =
                        doodle.tempShape.pos[1];
                    doodle.tempShape.pos[doodle.tempShape.pos.length - 2] =
                        doodle.tempShape.pos[0];
                    return;
                }
                doodle.tempShape.pos[doodle.tempShape.pos.length - 1] = doodle.mouse.dy;
                doodle.tempShape.pos[doodle.tempShape.pos.length - 2] = doodle.mouse.dx;
            },
        },
        // 圆
        [doodle.tools.circle]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.circle,
                    pos: [doodle.mouse.dx, doodle.mouse.dy, 0],
                    // 临时变量
                    temp: {
                        start: {
                            x: doodle.mouse.dx,
                            y: doodle.mouse.dy,
                        },
                        end: {
                            x: doodle.mouse.dx,
                            y: doodle.mouse.dy,
                        },
                    },
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (!doodle.tempShape.pos[2]) {
                    doodle.tempShape = null;
                    return;
                }
                delete doodle.tempShape.temp;
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.temp.end = {
                    x: doodle.mouse.dx,
                    y: doodle.mouse.dy,
                };
                const diffX = Math.abs(doodle.tempShape.temp.end.x - doodle.tempShape.temp.start.x);
                const diffY = Math.abs(doodle.tempShape.temp.end.y - doodle.tempShape.temp.start.y);
                const maxDiff = Math.max(diffX, diffY);
                const r = maxDiff / 2;
                const circleCenterPoint = {
                    x: (doodle.tempShape.temp.end.x + doodle.tempShape.temp.start.x) / 2,
                    y: (doodle.tempShape.temp.end.y + doodle.tempShape.temp.start.y) / 2,
                };
                doodle.tempShape.pos[0] = circleCenterPoint.x;
                doodle.tempShape.pos[1] = circleCenterPoint.y;
                doodle.tempShape.pos[2] = r;
            },
        },
        // 椭圆
        [doodle.tools.ellipse]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.ellipse,
                    pos: [doodle.mouse.dx, doodle.mouse.dy, 0, 0],
                    // 临时变量
                    temp: {
                        start: {
                            x: doodle.mouse.dx,
                            y: doodle.mouse.dy,
                        },
                        end: {
                            x: doodle.mouse.dx,
                            y: doodle.mouse.dy,
                        },
                    },
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (!doodle.tempShape.pos[2] || !doodle.tempShape.pos[3]) {
                    doodle.tempShape = null;
                    return;
                }
                delete doodle.tempShape.temp;
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.temp.end = {
                    x: doodle.mouse.dx,
                    y: doodle.mouse.dy,
                };
                const circleCenterPoint = {
                    x: (doodle.tempShape.temp.end.x + doodle.tempShape.temp.start.x) / 2,
                    y: (doodle.tempShape.temp.end.y + doodle.tempShape.temp.start.y) / 2,
                };
                doodle.tempShape.pos[0] = circleCenterPoint.x;
                doodle.tempShape.pos[1] = circleCenterPoint.y;
                doodle.tempShape.pos[2] =
                    Math.abs(doodle.tempShape.temp.end.x - doodle.tempShape.temp.start.x) / 2;
                doodle.tempShape.pos[3] =
                    Math.abs(doodle.tempShape.temp.end.y - doodle.tempShape.temp.start.y) / 2;
            },
        },
        // 路径
        [doodle.tools.path]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.path,
                    pos: [doodle.mouse.dx, doodle.mouse.dy],
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (doodle.tempShape.pos.length < 4) {
                    doodle.tempShape = null;
                    return;
                }
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.pos.push(doodle.mouse.dx);
                doodle.tempShape.pos.push(doodle.mouse.dy);
            },
        },
        // 闭合路径
        [doodle.tools.closed_path]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.closed_path,
                    pos: [doodle.mouse.dx, doodle.mouse.dy],
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (doodle.tempShape.pos.length < 4) {
                    doodle.tempShape = null;
                    return;
                }
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd & doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.pos.push(doodle.mouse.dx);
                doodle.tempShape.pos.push(doodle.mouse.dy);
            },
        },
        // 直线
        [doodle.tools.line]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.line,
                    pos: [
                        doodle.mouse.dx,
                        doodle.mouse.dy,
                        doodle.mouse.dx,
                        doodle.mouse.dy,
                    ],
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (doodle.tempShape.pos[0] === doodle.tempShape.pos[2] &&
                    doodle.tempShape.pos[1] === doodle.tempShape.pos[3]) {
                    doodle.tempShape = null;
                    return;
                }
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.pos[2] = doodle.mouse.dx;
                doodle.tempShape.pos[3] = doodle.mouse.dy;
            },
        },
        // 箭头直线
        [doodle.tools.arrow_line]: {
            // 按下
            handleMouseDown: () => {
                if (doodle.tempShape !== null) {
                    return;
                }
                doodle.tempShape = {
                    id: null,
                    type: doodle.tools.arrow_line,
                    pos: [
                        doodle.mouse.dx,
                        doodle.mouse.dy,
                        doodle.mouse.dx,
                        doodle.mouse.dy,
                    ],
                    color: doodle.brushColor,
                };
            },
            // 抬起
            handleMouseUp: () => {
                if (!doodle.tempShape) {
                    return;
                }
                if (doodle.tempShape.pos[0] === doodle.tempShape.pos[2] &&
                    doodle.tempShape.pos[1] === doodle.tempShape.pos[3]) {
                    doodle.tempShape = null;
                    return;
                }
                doodle.tempShape.id = doodle._newId();
                doodle.conf.onAdd && doodle.conf.onAdd(cloneDeep(doodle.tempShape));
                doodle.tempShape = null;
            },
            // 移动
            handleMouseMove: () => {
                if (!doodle.tempShape) {
                    return;
                }
                doodle.tempShape.pos[2] = doodle.mouse.dx;
                doodle.tempShape.pos[3] = doodle.mouse.dy;
            },
        },
        // 点
        [doodle.tools.point]: {
            // 按下
            handleMouseDown: () => {
                doodle.conf.onAdd &&
                    doodle.conf.onAdd({
                        id: doodle._newId(),
                        type: doodle.tools.point,
                        pos: [doodle.mouse.dx, doodle.mouse.dy],
                        color: doodle.brushColor,
                    });
            },
            // 抬起
            handleMouseUp: () => { },
            // 移动
            handleMouseMove: () => { },
        },
    };
    return toolsMouseMap[doodle.mode];
};

// Color helpers shared by the WebGL renderers / overlay.
const cache = new Map();
/** '#rrggbb' | '#rgb' | '#rrggbbaa' | 0xRRGGBB -> [r,g,b,a] in 0..255. */
function colorToRgba(color, fallback = [255, 0, 0, 255]) {
    if (Array.isArray(color)) {
        return [
            clampByte(color[0]),
            clampByte(color[1]),
            clampByte(color[2]),
            color.length > 3 ? clampByte(color[3]) : 255,
        ];
    }
    if (typeof color === "number" && Number.isFinite(color)) {
        return [(color >> 16) & 255, (color >> 8) & 255, color & 255, 255];
    }
    if (typeof color !== "string")
        return fallback;
    const key = color.trim().toLowerCase();
    const hit = cache.get(key);
    if (hit)
        return hit;
    let s = key.replace(/^#/, "");
    if (s.length === 3 || s.length === 4)
        s = s.split("").map((c) => c + c).join("");
    let out;
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) {
        const v = parseInt(s.slice(0, 6), 16);
        out = [(v >> 16) & 255, (v >> 8) & 255, v & 255, s.length === 8 ? parseInt(s.slice(6, 8), 16) : 255];
    }
    else {
        out = fallback;
    }
    cache.set(key, out);
    return out;
}
/** Pack RGB(A) into a Uint32 0xAARRGGBB for fast point-cloud input. */
function packRgba(r, g, b, a = 255) {
    return (((a & 255) << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)) >>> 0;
}
function unpackRgba(v) {
    return [(v >>> 16) & 255, (v >>> 8) & 255, v & 255, (v >>> 24) & 255];
}
function clampByte(v) {
    v = Number.isFinite(v) ? Math.round(v) : 0;
    return v < 0 ? 0 : v > 255 ? 255 : v;
}

// Doodle — read-only point cloud data preparation (pure CPU; no DOM/WebGL).
//
// `buildPointCloud(input, opts)` turns arbitrary point positions + colours into a
// compact, GPU-ready dataset:
//
//   exact layer   pos Float32Array(2N) + RGBA Uint8Array(4N)  (真实逐点 RGBA)
//                 + origin Uint32Array(N) (排序后下标 -> 输入下标) + 64×64 tile chunks
//   LOD layers    per-cell centroid / dominant colour / count, built for ~7 cell
//                 sizes adapted to the data span (span/8 .. span/512 by default),
//                 every layer tile-sorted so the renderer can cull and draw runs.
//   hit index     64×64 CSR grid over bounds (Uint32 point indices).
//
// Input:
//   positions: Float32Array(2N) | number[] (or any array-like of 2N finite numbers)
//   colors:    Uint8Array(4N) RGBA | Uint8Array(3N) RGB
//              | Uint32Array(N) of 0xRRGGBB (values > 0xFFFFFF are treated as 0xAARRGGBB)
//              | hex string[] (length N) | single color (hex string / 0xRRGGBB / [r,g,b(,a)])
//              | undefined -> opts.color ?? DEFAULT_COLOR
//   input may be {positions, colors} or the positions array itself.
//
// Colour policy (K ≤ 64):
//   * exact layer always stores the exact per-point RGBA (no palette loss).
//   * unique colours ≤ K (default 64): LOD dominant colour is the exact mode of the
//     cell, using all unique colours as the palette.
//   * unique colours > K: palette = top-K by frequency; all other colours share an
//     "other" bin whose representative is the (K+1)-th most frequent colour (a real
//     colour). Cell dominant = argmax(top-K counts, other count). `colorStats`
//     returns top-K + one `other` entry (counts sum to N), so legends stay honest.
//   * LOD colours are the cell's dominant colour only; minority colours are lost
//     (reported as `fidelity.dominantShare` / `multiColorCells`).
//
// All sizes are derived from the actual bounds — there is no hard-coded 4096 or
// 8-colour palette. `opts.width/height` (image pixels, as passed by the Doodle
// facade) are used only to extend the world bounds to the image rectangle; LOD
// cells always adapt to the resulting span.
const POINT_CLOUD_VERSION = 2;
const DEFAULT_COLOR$1 = "#ff5d6c";
const MAX_PALETTE = 64;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
/** Deterministic integer hash → [0,1); stable LOD jitter / tie-breaking. */
function hash01(i, salt = 0) {
    let h = Math.imul((i ^ salt) >>> 0, 0x9e3779b1);
    h ^= h >>> 15;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}
function rgbaToHex(r, g, b, a = 255) {
    const h = (v) => (v < 16 ? "0" : "") + (v & 255).toString(16);
    return a >= 255 ? `#${h(r)}${h(g)}${h(b)}` : `#${h(r)}${h(g)}${h(b)}${h(a)}`;
}
/** Parse [r,g,b(,a)] from a single color value; returns null if it is not a single color. */
function singleColorRgba(v) {
    if (v == null)
        return null;
    if (typeof v === "string" || typeof v === "number")
        return colorToRgba(v, [255, 0, 0, 255]);
    if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => typeof x === "number")) {
        return colorToRgba(v, [255, 0, 0, 255]);
    }
    if (typeof v === "object" && v !== null && Number.isFinite(v.r) && Number.isFinite(v.g) && Number.isFinite(v.b)) {
        return colorToRgba([v.r, v.g, v.b, v.a == null ? 255 : v.a], [255, 0, 0, 255]);
    }
    return null;
}
function finiteColorRgba(c, fallback) {
    const out = colorToRgba(c, fallback);
    if (!out || out.length !== 4 || out.some((x) => !Number.isFinite(x)))
        return fallback;
    return out;
}
function readPositions(input, opts) {
    let raw = input;
    if (input && typeof input === "object" && !Array.isArray(input) && !ArrayBuffer.isView(input)) {
        raw = input.positions ?? input.pos ?? input.points ?? null;
    }
    if (raw == null)
        throw new TypeError("buildPointCloud: positions array is required");
    let arr;
    if (raw instanceof Float32Array)
        arr = raw;
    else if (ArrayBuffer.isView(raw)) {
        const view = raw;
        if (view.length % 2 !== 0)
            throw new TypeError("buildPointCloud: positions length must be even (x,y pairs)");
        arr = new Float32Array(view.length);
        for (let i = 0; i < view.length; i++) {
            const v = view[i];
            if (!Number.isFinite(v))
                throw new TypeError(`buildPointCloud: non-finite position at ${i}`);
            arr[i] = v;
        }
    }
    else if (Array.isArray(raw) || (typeof raw === "object" && typeof raw.length === "number")) {
        if (raw.length % 2 !== 0)
            throw new TypeError("buildPointCloud: positions length must be even (x,y pairs)");
        arr = new Float32Array(raw.length);
        for (let i = 0; i < raw.length; i++) {
            const v = raw[i];
            if (!Number.isFinite(v))
                throw new TypeError(`buildPointCloud: non-finite position at ${i}`);
            arr[i] = v;
        }
    }
    else {
        throw new TypeError("buildPointCloud: positions must be Float32Array(2N) or number[]");
    }
    if (arr.length % 2 !== 0)
        throw new TypeError("buildPointCloud: positions length must be even (x,y pairs)");
    return { arr, n: arr.length >> 1 };
}
function readColorInput(input, opts) {
    if (input && typeof input === "object" && !Array.isArray(input) && !ArrayBuffer.isView(input)) {
        if (input.colors != null)
            return input.colors;
        if (input.color != null)
            return input.color;
    }
    if (opts.colors != null)
        return opts.colors;
    if (opts.color != null)
        return opts.color;
    return undefined;
}
function normalizeBounds(computed, opts) {
    let { minX, minY, maxX, maxY } = computed;
    const include = (x, y) => {
        if (!Number.isFinite(x) || !Number.isFinite(y))
            return;
        if (x < minX)
            minX = x;
        if (x > maxX)
            maxX = x;
        if (y < minY)
            minY = y;
        if (y > maxY)
            maxY = y;
    };
    // image rectangle (the Doodle facade passes the OSD image width/height)
    const w = Number(opts.width);
    const h = Number(opts.height);
    if (w > 0 && h > 0) {
        include(0, 0);
        include(w, h);
    }
    const b = opts.bounds;
    if (b) {
        if (Array.isArray(b) && b.length >= 4) {
            include(b[0], b[1]);
            include(b[2], b[3]);
        }
        else if (Number.isFinite(b.width) && Number.isFinite(b.height)) {
            const x = Number.isFinite(b.x) ? b.x : Number.isFinite(b.minX) ? b.minX : 0;
            const y = Number.isFinite(b.y) ? b.y : Number.isFinite(b.minY) ? b.minY : 0;
            include(x, y);
            include(x + b.width, y + b.height);
        }
        else {
            include(Number(b.minX), Number(b.minY));
            include(Number(b.maxX), Number(b.maxY));
        }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
        minX = minY = maxX = maxY = 0;
    }
    const width = Math.max(0, maxX - minX);
    const height = Math.max(0, maxY - minY);
    return { minX, minY, maxX, maxY, width, height };
}
function readBounds(positions, n, opts) {
    if (n === 0) {
        let minX = 0, minY = 0, maxX = 0, maxY = 0;
        const w = Number(opts.width), h = Number(opts.height);
        if (w > 0 && h > 0) {
            maxX = w;
            maxY = h;
        }
        return normalizeBounds({ minX, minY, maxX, maxY }, { ...opts, width: 0, height: 0 });
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
        const x = positions[2 * i];
        const y = positions[2 * i + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y))
            throw new TypeError(`buildPointCloud: non-finite position at point ${i}`);
        if (x < minX)
            minX = x;
        if (x > maxX)
            maxX = x;
        if (y < minY)
            minY = y;
        if (y > maxY)
            maxY = y;
    }
    return normalizeBounds({ minX, minY, maxX, maxY }, opts);
}
/**
 * Parse any supported colour input into raw RGBA bytes + a frequency map of packed
 * 0xAARRGGBB keys. Does not allocate per-point JS objects.
 */
function parseColors(colorInput, n) {
    const counts = new Map();
    let raw = null;
    let mode = "single";
    let defaultRgba = [255, 255, 255, 255];
    const countKey = (key) => counts.set(key, (counts.get(key) || 0) + 1);
    if (colorInput == null) {
        mode = "default";
        defaultRgba = finiteColorRgba(DEFAULT_COLOR$1, [255, 93, 108, 255]);
        raw = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) {
            raw[4 * i] = defaultRgba[0];
            raw[4 * i + 1] = defaultRgba[1];
            raw[4 * i + 2] = defaultRgba[2];
            raw[4 * i + 3] = defaultRgba[3];
        }
        if (n > 0)
            counts.set(packRgba(defaultRgba[0], defaultRgba[1], defaultRgba[2], defaultRgba[3]), n);
        return { raw, counts, mode };
    }
    // ---- single color (string / number / 3-4 number tuple / {r,g,b,a}) ----
    const single = singleColorRgba(colorInput);
    if (single) {
        defaultRgba = finiteColorRgba(single, [255, 0, 0, 255]);
        mode = "single";
        raw = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) {
            raw[4 * i] = defaultRgba[0];
            raw[4 * i + 1] = defaultRgba[1];
            raw[4 * i + 2] = defaultRgba[2];
            raw[4 * i + 3] = defaultRgba[3];
        }
        if (n > 0)
            counts.set(packRgba(defaultRgba[0], defaultRgba[1], defaultRgba[2], defaultRgba[3]), n);
        return { raw, counts, mode };
    }
    // ---- per-point typed arrays ----
    if (ArrayBuffer.isView(colorInput)) {
        const view = colorInput;
        if (view instanceof Uint8Array || view instanceof Uint8ClampedArray) {
            if (view.length === n * 4) {
                mode = "rgba8";
                raw = view instanceof Uint8Array ? view : new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
                for (let i = 0; i < n; i++) {
                    countKey(packRgba(raw[4 * i], raw[4 * i + 1], raw[4 * i + 2], raw[4 * i + 3]));
                }
                return { raw, counts, mode, borrow: true };
            }
            if (view.length === n * 3) {
                mode = "rgb8";
                raw = new Uint8Array(n * 4);
                for (let i = 0; i < n; i++) {
                    const r = view[3 * i], g = view[3 * i + 1], b = view[3 * i + 2];
                    raw[4 * i] = r;
                    raw[4 * i + 1] = g;
                    raw[4 * i + 2] = b;
                    raw[4 * i + 3] = 255;
                    countKey(packRgba(r, g, b, 255));
                }
                return { raw, counts, mode, borrow: true };
            }
            throw new TypeError(`buildPointCloud: Uint8 colors must be RGBA (${n * 4} bytes) or RGB (${n * 3} bytes), got ${view.length}`);
        }
        if (view instanceof Uint32Array) {
            if (view.length !== n)
                throw new TypeError(`buildPointCloud: Uint32 colors must have length N=${n}, got ${view.length}`);
            mode = "u32";
            raw = new Uint8Array(n * 4);
            for (let i = 0; i < n; i++) {
                const v = view[i] >>> 0;
                let r, g, b, a;
                if (v > 0xffffff) {
                    a = (v >>> 24) & 255;
                    r = (v >>> 16) & 255;
                    g = (v >>> 8) & 255;
                    b = v & 255;
                }
                else {
                    r = (v >>> 16) & 255;
                    g = (v >>> 8) & 255;
                    b = v & 255;
                    a = 255;
                }
                raw[4 * i] = r;
                raw[4 * i + 1] = g;
                raw[4 * i + 2] = b;
                raw[4 * i + 3] = a;
                countKey(packRgba(r, g, b, a));
            }
            return { raw, counts, mode };
        }
        throw new TypeError("buildPointCloud: colors must be Uint8Array RGBA/RGB, Uint32Array, hex string[], or a single color");
    }
    // ---- per-point array (hex strings, or numeric packed colours when N > 4) ----
    if (Array.isArray(colorInput)) {
        const perPoint = colorInput.length === n && (n > 4 || typeof colorInput[0] === "string" || n === 1);
        if (!perPoint) {
            // length 1 string with N>1 → treat as a single color (lenient)
            if (colorInput.length === 1) {
                return parseColors(colorInput[0], n);
            }
            throw new TypeError(`buildPointCloud: colors[] length ${colorInput.length} does not match N=${n}`);
        }
        mode = typeof colorInput[0] === "string" ? "hex[]" : "packed[]";
        raw = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) {
            const c = colorInput[i];
            const rgba = finiteColorRgba(c, [255, 0, 0, 255]);
            raw[4 * i] = rgba[0];
            raw[4 * i + 1] = rgba[1];
            raw[4 * i + 2] = rgba[2];
            raw[4 * i + 3] = rgba[3];
            countKey(packRgba(rgba[0], rgba[1], rgba[2], rgba[3]));
        }
        return { raw, counts, mode };
    }
    throw new TypeError("buildPointCloud: unsupported colors input");
}
function buildPalette(counts, n, maxPalette) {
    const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const uniqueColors = entries.length;
    const K = clamp(Math.floor(maxPalette) || MAX_PALETTE, 1, MAX_PALETTE);
    const use = Math.min(K, uniqueColors);
    const top = entries.slice(0, use);
    const otherEntry = entries[use] || null;
    const palette = top.map(([color, count]) => {
        const rgba = unpackRgba(color);
        return { color, rgba, hex: rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]), count };
    });
    const paletteKeys = top.map((e) => e[0]);
    const otherColor = otherEntry ? otherEntry[0] : 0;
    const otherCount = otherEntry ? n - top.reduce((s, e) => s + e[1], 0) : 0;
    const bins = use + (otherEntry ? 1 : 0);
    const keyToBin = new Map();
    for (let i = 0; i < paletteKeys.length; i++)
        keyToBin.set(paletteKeys[i], i);
    const binRgba = new Array(bins);
    for (let i = 0; i < use; i++)
        binRgba[i] = palette[i].rgba;
    if (otherEntry)
        binRgba[use] = unpackRgba(otherColor);
    const colorStats = palette.map((p) => ({ color: p.color, rgba: p.rgba, hex: p.hex, count: p.count }));
    if (otherEntry) {
        const rgba = unpackRgba(otherColor);
        colorStats.push({ color: otherColor, rgba, hex: rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]), count: otherCount, other: true });
    }
    return { palette, paletteKeys, otherColor, otherCount, bins, keyToBin, binRgba, colorStats, uniqueColors, topK: use, hasOther: !!otherEntry, maxPalette: K };
}
/** Assign each point a palette bin (0..bins-1) from its raw RGBA bytes. */
function assignBins(raw, n, pal, cats) {
    if (pal.bins === 1) {
        cats.fill(0);
        return;
    }
    const { keyToBin, bins } = pal;
    const otherBin = bins - 1;
    const hasOther = pal.hasOther;
    for (let i = 0; i < n; i++) {
        const key = packRgba(raw[4 * i], raw[4 * i + 1], raw[4 * i + 2], raw[4 * i + 3]);
        const b = keyToBin.get(key);
        cats[i] = b === undefined ? (hasOther ? otherBin : 0) : b;
    }
}
function tileLayout(bounds, span, opts) {
    const divisions = clamp(Math.floor(opts.tileDivisions ?? 64), 1, 128);
    const tileSize = Math.max(span / divisions, 1e-9);
    const tilesX = clamp(Math.max(1, Math.ceil(bounds.width / tileSize - 1e-9)), 1, divisions);
    const tilesY = clamp(Math.max(1, Math.ceil(bounds.height / tileSize - 1e-9)), 1, divisions);
    return { tileSize, tilesX, tilesY, tileCount: tilesX * tilesY, divisions };
}
/**
 * Counting-sort points by tile. Returns contiguous chunks, source indices, etc.
 * `originSrc` (optional) maps selected-array index -> original source index; used by
 * filterPointCloud so a subset keeps the input index of the base point.
 */
function tileSort(rawPos, rawColors, rawCats, n, bounds, layout, originSrc = null) {
    const { tileSize, tilesX, tilesY, tileCount } = layout;
    const { minX, minY } = bounds;
    const tileOf = new Uint16Array(n);
    const counts = new Uint32Array(tileCount);
    for (let i = 0; i < n; i++) {
        let tx = Math.floor((rawPos[2 * i] - minX) / tileSize);
        let ty = Math.floor((rawPos[2 * i + 1] - minY) / tileSize);
        if (tx < 0)
            tx = 0;
        else if (tx >= tilesX)
            tx = tilesX - 1;
        if (ty < 0)
            ty = 0;
        else if (ty >= tilesY)
            ty = tilesY - 1;
        const t = ty * tilesX + tx;
        tileOf[i] = t;
        counts[t]++;
    }
    const start = new Int32Array(tileCount + 1);
    for (let t = 0; t < tileCount; t++)
        start[t + 1] = start[t] + counts[t];
    const cursor = start.slice(0, tileCount);
    const pos = new Float32Array(n * 2);
    const colors = new Uint8Array(n * 4);
    const cats = new Uint8Array(n);
    const origin = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
        const j = cursor[tileOf[i]]++;
        pos[2 * j] = rawPos[2 * i];
        pos[2 * j + 1] = rawPos[2 * i + 1];
        colors[4 * j] = rawColors[4 * i];
        colors[4 * j + 1] = rawColors[4 * i + 1];
        colors[4 * j + 2] = rawColors[4 * i + 2];
        colors[4 * j + 3] = rawColors[4 * i + 3];
        cats[j] = rawCats[i];
        origin[j] = originSrc ? originSrc[i] : i;
    }
    const chunks = [];
    for (let t = 0; t < tileCount; t++) {
        const count = counts[t];
        if (!count)
            continue;
        const s = start[t];
        let minXc = Infinity, minYc = Infinity, maxXc = -Infinity, maxYc = -Infinity;
        for (let j = s; j < s + count; j++) {
            const x = pos[2 * j], y = pos[2 * j + 1];
            if (x < minXc)
                minXc = x;
            if (x > maxXc)
                maxXc = x;
            if (y < minYc)
                minYc = y;
            if (y > maxYc)
                maxYc = y;
        }
        chunks.push({ index: t, start: s, count, minX: minXc, minY: minYc, maxX: maxXc, maxY: maxYc });
    }
    return { pos, colors, cats, origin, chunks, tileOf };
}
function buildHitIndex(pos, n, bounds, hitDivisions) {
    const cols = clamp(Math.floor(hitDivisions ?? 64), 1, 256);
    const rows = cols;
    const cellW = bounds.width > 0 ? bounds.width / cols : 1;
    const cellH = bounds.height > 0 ? bounds.height / rows : 1;
    const M = cols * rows;
    const counts = new Uint32Array(M);
    const cellOf = (i) => {
        let cx = Math.floor((pos[2 * i] - bounds.minX) / cellW);
        let cy = Math.floor((pos[2 * i + 1] - bounds.minY) / cellH);
        if (cx < 0)
            cx = 0;
        else if (cx >= cols)
            cx = cols - 1;
        if (cy < 0)
            cy = 0;
        else if (cy >= rows)
            cy = rows - 1;
        return cy * cols + cx;
    };
    for (let i = 0; i < n; i++)
        counts[cellOf(i)]++;
    const start = new Int32Array(M + 1);
    for (let c = 0; c < M; c++)
        start[c + 1] = start[c] + counts[c];
    const cursor = start.slice(0, M);
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++)
        idx[cursor[cellOf(i)]++] = i;
    return { cols, rows, cellW, cellH, minX: bounds.minX, minY: bounds.minY, start, idx };
}
const JITTER_SALT_X = 0x1b873593;
const JITTER_SALT_Y = 0xcc9e2d51;
function aggregateLevel(exact, cats, n, bounds, layout, cell, opts, pal) {
    const { minX, minY, maxX, maxY, width, height } = bounds;
    const gw = Math.max(1, Math.ceil(width / cell - 1e-9));
    const gh = Math.max(1, Math.ceil(height / cell - 1e-9));
    const M = gw * gh;
    const count = new Uint32Array(M);
    const sumX = new Float64Array(M);
    const sumY = new Float64Array(M);
    const bins = pal.bins;
    const cc = new Uint16Array(M * bins);
    for (let i = 0; i < n; i++) {
        const x = exact.pos[2 * i], y = exact.pos[2 * i + 1];
        // Use real division (not * (1/cell)) so cell boundaries match the canonical
        // floor((x-minX)/cell) used by tests/hit indexing; avoids 1-ulp misclassification.
        let cx = Math.floor((x - minX) / cell);
        let cy = Math.floor((y - minY) / cell);
        if (cx < 0)
            cx = 0;
        else if (cx >= gw)
            cx = gw - 1;
        if (cy < 0)
            cy = 0;
        else if (cy >= gh)
            cy = gh - 1;
        const ci = cy * gw + cx;
        count[ci]++;
        sumX[ci] += x;
        sumY[ci] += y;
        const k = ci * bins + cats[i];
        if (cc[k] < 65535)
            cc[k]++; // saturating per-colour counts (argmax only; total count is exact)
    }
    let occ = 0;
    for (let ci = 0; ci < M; ci++)
        if (count[ci])
            occ++;
    const occList = new Uint32Array(occ);
    const occTile = new Uint16Array(occ);
    const outPosTmp = new Float32Array(occ * 2);
    const outCountTmp = new Uint32Array(occ);
    const outBinTmp = new Uint8Array(occ);
    const tileCounts = new Uint32Array(layout.tileCount);
    const jitter = opts.lodJitter == null ? 0.35 : Number(opts.lodJitter);
    let domSum = 0;
    let multiColorCells = 0;
    let otherDominated = 0;
    let oi = 0;
    const { tileSize, tilesX, tilesY, tileCount } = layout;
    for (let ci = 0; ci < M; ci++) {
        const c = count[ci];
        if (!c)
            continue;
        occList[oi] = ci;
        const base = ci * bins;
        let bestBin = 0, bestCount = -1, kinds = 0;
        for (let k = 0; k < bins; k++) {
            const v = cc[base + k];
            if (v > 0)
                kinds++;
            if (v > bestCount) {
                bestCount = v;
                bestBin = k;
            }
        }
        domSum += bestCount;
        if (kinds > 1)
            multiColorCells++;
        if (pal.hasOther && bestBin === bins - 1)
            otherDominated++;
        outBinTmp[oi] = bestBin;
        const cx = ci % gw;
        const cy = (ci / gw) | 0;
        let x = sumX[ci] / c;
        let y = sumY[ci] / c;
        if (jitter > 0) {
            const x0 = minX + cx * cell, y0 = minY + cy * cell;
            // Keep the jittered centroid safely inside its own cell (and bounds): after
            // storing to Float32 a position clamped to an exact cell edge may round across
            // the boundary and floor() would classify it as the neighbouring cell.
            const inset = 1e-3 * cell;
            const x1 = Math.min(x0 + cell, maxX) - inset;
            const y1 = Math.min(y0 + cell, maxY) - inset;
            const jx = (hash01(ci, JITTER_SALT_X) - 0.5) * jitter * cell;
            const jy = (hash01(ci, JITTER_SALT_Y) - 0.5) * jitter * cell;
            x = x1 > x0 + inset ? clamp(x + jx, x0 + inset, x1) : x0;
            y = y1 > y0 + inset ? clamp(y + jy, y0 + inset, y1) : y0;
        }
        outPosTmp[2 * oi] = x;
        outPosTmp[2 * oi + 1] = y;
        outCountTmp[oi] = c;
        let tx = Math.floor((x - minX) / tileSize);
        let ty = Math.floor((y - minY) / tileSize);
        if (tx < 0)
            tx = 0;
        else if (tx >= tilesX)
            tx = tilesX - 1;
        if (ty < 0)
            ty = 0;
        else if (ty >= tilesY)
            ty = tilesY - 1;
        const t = ty * tilesX + tx;
        occTile[oi] = t;
        tileCounts[t]++;
        oi++;
    }
    // sort aggregate points by tile (contiguous chunks for culling)
    const start = new Int32Array(tileCount + 1);
    for (let t = 0; t < tileCount; t++)
        start[t + 1] = start[t] + tileCounts[t];
    const cursor = start.slice(0, tileCount);
    const pos = new Float32Array(occ * 2);
    const colors = new Uint8Array(occ * 4);
    const counts = new Uint32Array(occ);
    for (let k = 0; k < occ; k++) {
        const j = cursor[occTile[k]]++;
        pos[2 * j] = outPosTmp[2 * k];
        pos[2 * j + 1] = outPosTmp[2 * k + 1];
        const rgba = pal.binRgba[outBinTmp[k]];
        colors[4 * j] = rgba[0];
        colors[4 * j + 1] = rgba[1];
        colors[4 * j + 2] = rgba[2];
        colors[4 * j + 3] = rgba[3];
        counts[j] = outCountTmp[k];
    }
    const chunks = [];
    for (let t = 0; t < tileCount; t++) {
        const c = tileCounts[t];
        if (!c)
            continue;
        const s = start[t];
        let minXc = Infinity, minYc = Infinity, maxXc = -Infinity, maxYc = -Infinity;
        for (let j = s; j < s + c; j++) {
            const x = pos[2 * j], y = pos[2 * j + 1];
            if (x < minXc)
                minXc = x;
            if (x > maxXc)
                maxXc = x;
            if (y < minYc)
                minYc = y;
            if (y > maxYc)
                maxYc = y;
        }
        chunks.push({ index: t, start: s, count: c, minX: minXc, minY: minYc, maxX: maxXc, maxY: maxYc });
    }
    return {
        layer: {
            kind: "lod",
            cell,
            n: occ,
            pos,
            colors,
            counts,
            chunks,
            jitter,
            grid: { cols: gw, rows: gh },
            fidelity: {
                dominantShare: n ? domSum / n : 1,
                multiColorCells,
                cells: occ,
                otherDominated,
            },
        },
        domSum,
    };
}
/**
 * Build a point-cloud dataset.
 *
 * @param {{positions: Float32Array|number[], colors?: any, color?: any}|Float32Array|number[]} input
 * @param {object} [opts]
 *   width, height        - optional image-pixel extent; world bounds are expanded to include 0..w × 0..h
 *   bounds               - optional explicit world rect (expanded to include data); {minX,minY,maxX,maxY} or {x,y,width,height}
 *   color                - default single colour when input has no colours (default DEFAULT_COLOR)
 *   maxPalette           - top-K palette for LOD (1..64; default 64)
 *   lodLevels            - number of LOD levels (default 7)
 *   lodDivisions         - finest cell = span / lodDivisions (default 512 → span/512 … span/8)
 *   lodGrowth            - cell growth factor (default 2)
 *   lodJitter            - centroid jitter as fraction of cell (default 0.35; 0 = exact centroid)
 *   tileDivisions        - tile = span / tileDivisions (default 64 → ≤ 4096 chunks per layer)
 *   hitDivisions         - hit grid columns/rows (default 64 → 64×64)
 *   seed                 - reserved (jitter is hash-based / deterministic)
 * @returns {object} dataset
 */
function buildPointCloud(input, opts = {}) {
    const tStart = now();
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
    const report = (phase, fraction, extra = {}) => {
        if (!onProgress)
            return;
        try {
            onProgress({ phase, fraction: clamp(fraction, 0, 1), ...extra });
        }
        catch { /* a UI callback must not break the build */ }
    };
    report("parse", 0);
    const { arr: rawPos, n } = readPositions(input);
    const colorInput = readColorInput(input, opts);
    const bounds = readBounds(rawPos, n, opts);
    const span = Math.max(bounds.width, bounds.height) || 1;
    const tBounds = now();
    report("parse", 0.05);
    const parsedColors = parseColors(colorInput, n);
    const rawColors = parsedColors.raw;
    const pal = buildPalette(parsedColors.counts, n, opts.maxPalette ?? MAX_PALETTE);
    const catsRaw = new Uint8Array(n);
    assignBins(rawColors, n, pal, catsRaw);
    const tColors = now();
    report("colors", 0.25);
    const layout = tileLayout(bounds, span, opts);
    let exact;
    let hit;
    let lod = [];
    const timings = { colorsMs: tColors - tBounds, lodPerLevel: [] };
    let tTile = tColors;
    if (n === 0) {
        exact = {
            kind: "exact", n: 0, pos: new Float32Array(0), colors: new Uint8Array(0), cats: new Uint8Array(0),
            origin: new Uint32Array(0), chunks: [],
        };
        hit = {
            cols: clamp(Math.floor(opts.hitDivisions ?? 64), 1, 256), rows: clamp(Math.floor(opts.hitDivisions ?? 64), 1, 256),
            cellW: 1, cellH: 1, minX: bounds.minX, minY: bounds.minY,
            start: new Int32Array(clamp(Math.floor(opts.hitDivisions ?? 64), 1, 256) ** 2 + 1), idx: new Uint32Array(0),
        };
        lod = [];
        timings.tileSortMs = 0;
        timings.hitMs = 0;
        timings.lodMs = 0;
        report("tileSort", 0.45);
        report("hit", 0.55);
        report("lod", 1, { level: 0, levels: 0 });
    }
    else {
        const sorted = tileSort(rawPos, rawColors, catsRaw, n, bounds, layout);
        const tTileEnd = now();
        timings.tileSortMs = tTileEnd - tTile;
        exact = {
            kind: "exact", n, pos: sorted.pos, colors: sorted.colors, cats: sorted.cats,
            origin: sorted.origin, chunks: sorted.chunks,
        };
        report("tileSort", 0.45);
        const tHit0 = now();
        hit = buildHitIndex(exact.pos, n, bounds, opts.hitDivisions ?? 64);
        const tHit1 = now();
        timings.hitMs = tHit1 - tHit0;
        report("hit", 0.55);
        // LOD cells: adaptive to span. finest = span / lodDivisions; coarser × growth.
        const finest = opts.lodDivisions ? span / Math.max(1, Number(opts.lodDivisions)) : span / 512;
        const growth = opts.lodGrowth ? Number(opts.lodGrowth) : 2;
        const levels = clamp(Math.floor(opts.lodLevels ?? 7), 1, 12);
        let cells;
        if (Array.isArray(opts.lodCells) && opts.lodCells.length) {
            cells = opts.lodCells.map(Number).filter((c) => Number.isFinite(c) && c > 0);
        }
        else {
            cells = [];
            for (let k = 0; k < levels; k++)
                cells.push(finest * Math.pow(growth, k));
        }
        // coarsest → finest (renderer selection order)
        cells = [...new Set(cells)].sort((a, b) => b - a);
        let tLod = now();
        for (let li = 0; li < cells.length; li++) {
            const cell = cells[li];
            const a = now();
            const res = aggregateLevel(exact, sorted.cats, n, bounds, layout, cell, opts, pal);
            const b = now();
            lod.push(res.layer);
            timings.lodPerLevel.push({ cell, ms: b - a, count: res.layer.n, chunks: res.layer.chunks.length });
            tLod = b;
            report("lod", 0.55 + 0.45 * ((li + 1) / cells.length), { level: li, levels: cells.length, cell });
        }
        timings.lodMs = tLod - tHit1;
    }
    timings.totalMs = now() - tStart;
    let bytes = 0;
    const byteParts = {};
    const addBytes = (name, v) => { const b = v.byteLength || 0; byteParts[name] = (byteParts[name] || 0) + b; bytes += b; };
    addBytes("exactPos", exact.pos);
    addBytes("exactColors", exact.colors);
    addBytes("exactCats", exact.cats);
    addBytes("exactOrigin", exact.origin);
    addBytes("hitIndex", hit.idx);
    addBytes("hitStart", hit.start);
    for (const l of lod) {
        addBytes("lodPos", l.pos);
        addBytes("lodColors", l.colors);
        addBytes("lodCounts", l.counts);
    }
    byteParts.total = bytes;
    const dataset = {
        version: POINT_CLOUD_VERSION,
        n,
        count: n,
        bounds,
        span,
        exact,
        lod,
        lodCells: lod.map((l) => l.cell),
        hit,
        palette: pal.palette,
        paletteKeys: pal.paletteKeys,
        otherColor: pal.otherColor,
        otherCount: pal.otherCount,
        colorStats: pal.colorStats,
        uniqueColors: pal.uniqueColors,
        paletteSize: pal.palette.length,
        colorMode: parsedColors.mode,
        fidelity: lod.map((l) => ({ cell: l.cell, ...l.fidelity })),
        timings,
        bytes: byteParts,
        meta: {
            maxPalette: pal.maxPalette,
            topK: pal.topK,
            hasOther: pal.hasOther,
            lodLevels: lod.length,
            lodJitter: opts.lodJitter == null ? 0.35 : Number(opts.lodJitter),
            tileDivisions: layout.divisions,
            tileSize: layout.tileSize,
            tilesX: layout.tilesX,
            tilesY: layout.tilesY,
            tileCount: layout.tileCount,
            hitDivisions: hit.cols,
            colorMode: parsedColors.mode,
            width: Number(opts.width) || null,
            height: Number(opts.height) || null,
            cats: "paletteBin",
        },
    };
    report("done", 1);
    return dataset;
}
/**
 * Nearest exact point within `radiusWorld` (grid-accelerated; never scans all N).
 * Returns {index, sourceIndex, x, y, r,g,b,a, rgba, color, colorInt, hex, distance, checked, queryMs}
 * where `index` is the internal (tile-sorted) index used by the renderer ring and
 * `sourceIndex` is the original input index; `color` is a '#rrggbb[aa]' string and
 * `colorInt` is packed 0xAARRGGBB. Returns null if nothing is within the radius.
 */
function pickPoint(dataset, wx, wy, radiusWorld) {
    if (!dataset || !dataset.hit || !(dataset.n > 0))
        return null;
    const t0 = now();
    const { hit, exact, bounds } = dataset;
    const { start, idx, cols, rows, cellW, cellH } = hit;
    const r = Math.max(1e-9, Number.isFinite(radiusWorld) ? radiusWorld : 0);
    const minX = bounds.minX, minY = bounds.minY;
    let cx0 = Math.floor((wx - r - minX) / cellW);
    let cx1 = Math.floor((wx + r - minX) / cellW);
    let cy0 = Math.floor((wy - r - minY) / cellH);
    let cy1 = Math.floor((wy + r - minY) / cellH);
    if (cx0 < 0)
        cx0 = 0;
    if (cy0 < 0)
        cy0 = 0;
    if (cx1 >= cols)
        cx1 = cols - 1;
    if (cy1 >= rows)
        cy1 = rows - 1;
    const pos = exact.pos;
    let bestD2 = r * r;
    let best = -1;
    let checked = 0;
    for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
            const c = cy * cols + cx;
            const s = start[c], e = start[c + 1];
            for (let k = s; k < e; k++) {
                const i = idx[k];
                const dx = pos[2 * i] - wx;
                const dy = pos[2 * i + 1] - wy;
                const d2 = dx * dx + dy * dy;
                checked++;
                if (d2 <= bestD2) {
                    bestD2 = d2;
                    best = i;
                }
            }
        }
    }
    if (best < 0)
        return null;
    const o = 4 * best;
    const r8 = exact.colors[o], g8 = exact.colors[o + 1], b8 = exact.colors[o + 2], a8 = exact.colors[o + 3];
    const hex = rgbaToHex(r8, g8, b8, a8);
    const colorInt = packRgba(r8, g8, b8, a8);
    return {
        index: best,
        sourceIndex: exact.origin ? exact.origin[best] : best,
        x: pos[2 * best],
        y: pos[2 * best + 1],
        r: r8, g: g8, b: b8, a: a8,
        rgba: [r8, g8, b8, a8],
        color: hex,
        hex,
        colorInt,
        distance: Math.sqrt(bestD2),
        checked,
        queryMs: now() - t0,
    };
}
// ─────────────────────────────────────────────────────────────────────────────
// Task-9 additions: palette categories, filtering, attribute queries, progress.
// (buildPointCloud() above gained exact.cats + opts.onProgress; everything here
//  is additive — the synchronous build/pick API stays compatible.)
const HEX2 = (() => {
    const t = new Array(256);
    for (let i = 0; i < 256; i++)
        t[i] = (i < 16 ? "0" : "") + i.toString(16);
    return t;
})();
function hexFromBytes(r, g, b, a = 255) {
    return a >= 255 ? `#${HEX2[r]}${HEX2[g]}${HEX2[b]}` : `#${HEX2[r]}${HEX2[g]}${HEX2[b]}${HEX2[a]}`;
}
/** Per-query small hex cache (8-colour data -> 8 strings; capped for many-colour data). */
function cachedHex(cache, r, g, b, a) {
    if (!cache)
        return hexFromBytes(r, g, b, a);
    const key = packRgba(r, g, b, a);
    let h = cache.get(key);
    if (h === undefined) {
        h = hexFromBytes(r, g, b, a);
        if (cache.size < 8192)
            cache.set(key, h);
    }
    return h;
}
/**
 * Reused object passed to queryPointCloud's where(pointInfo) callback. Class fields
 * are plain (fast hidden class); colour fields are prototype getters so they are
 * only formatted when the callback actually reads them. Do not retain the object.
 */
class QueryPointInfo {
    constructor(hexCache) {
        this.index = 0;
        this.sourceIndex = 0;
        this.x = 0;
        this.y = 0;
        this.category = 0;
        this.cat = 0;
        this.r = 0;
        this.g = 0;
        this.b = 0;
        this.a = 0;
        this.colorInt = 0;
        this.categoryColor = "";
        this.categoryKey = 0;
        this._hexCache = hexCache || null;
        this._rgba = [0, 0, 0, 0];
    }
    get rgba() {
        const a = this._rgba;
        a[0] = this.r;
        a[1] = this.g;
        a[2] = this.b;
        a[3] = this.a;
        return a;
    }
    get color() { return cachedHex(this._hexCache, this.r, this.g, this.b, this.a); }
    get hex() { return this.color; }
}
function binsInfo(dataset) {
    const palette = dataset?.palette || [];
    const hasOther = dataset?.meta?.hasOther != null
        ? !!dataset.meta.hasOther
        : !!(dataset?.otherCount > 0 || dataset?.otherColor);
    return { palette, hasOther, numBins: palette.length + (hasOther ? 1 : 0) };
}
/**
 * exact.cats for datasets built before cats existed: derive from exact RGBA bytes
 * using the palette keys (other bin = last). Cached on exact.cats. New datasets
 * always carry exact.cats directly, so this is only a compatibility fallback.
 */
function getExactCats(dataset) {
    const ex = dataset?.exact;
    if (!ex)
        return new Uint8Array(0);
    if (ex.cats instanceof Uint8Array)
        return ex.cats;
    const n = ex.n || 0;
    const cats = new Uint8Array(n);
    const info = binsInfo(dataset);
    const keys = dataset.paletteKeys || info.palette.map((p) => p.color);
    const keyToBin = new Map();
    for (let i = 0; i < keys.length; i++)
        keyToBin.set(keys[i] >>> 0, i);
    const otherBin = keys.length;
    const c = ex.colors;
    for (let i = 0; i < n; i++) {
        const key = packRgba(c[4 * i], c[4 * i + 1], c[4 * i + 2], c[4 * i + 3]);
        const b = keyToBin.get(key);
        cats[i] = b === undefined ? (info.hasOther ? otherBin : 0) : b;
    }
    try {
        Object.defineProperty(ex, "cats", { value: cats, writable: true, configurable: true, enumerable: true });
    }
    catch {
        ex.cats = cats;
    }
    return cats;
}
/**
 * Build the category descriptor list (palette order, optional synthetic "other"
 * last). `counts` can override the counts (used by query histograms); otherwise
 * counts come from dataset.colorStats / palette.
 *
 * Fields: {index, color, hex, rgba, count, key, colorInt, present, other?}
 *   index    bin index used by exact.cats (other = palette.length, last)
 *   color    '#rrggbb' | '#rrggbbaa' (same shape as pickPoint().color; CSS-friendly)
 *   hex      alias of color
 *   key      packed 0xAARRGGBB colour key (same value as colorInt)
 *   other    true only for the synthetic top-K overflow bucket
 */
function buildCategoryList(dataset, counts = null) {
    if (!dataset || !Array.isArray(dataset.palette) || !dataset.palette.length)
        return [];
    const { palette, hasOther } = binsInfo(dataset);
    const cs = dataset.colorStats || [];
    const out = [];
    for (let i = 0; i < palette.length; i++) {
        const p = palette[i];
        const rgba = Array.isArray(p.rgba) ? p.rgba : unpackRgba(p.color >>> 0);
        const hex = p.hex || rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]);
        const count = counts ? (counts[i] || 0) : (cs[i]?.count ?? p.count ?? 0);
        out.push({
            index: i, color: hex, hex, rgba: [rgba[0], rgba[1], rgba[2], rgba[3]], count,
            key: p.color >>> 0, colorInt: p.color >>> 0, present: count > 0,
        });
    }
    if (hasOther) {
        const oc = dataset.otherColor >>> 0;
        const rgba = unpackRgba(oc);
        const hex = rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]);
        const count = counts
            ? (counts[palette.length] || 0)
            : (dataset.otherCount ?? cs[palette.length]?.count ?? 0);
        out.push({
            index: palette.length, color: hex, hex, rgba: [rgba[0], rgba[1], rgba[2], rgba[3]], count,
            key: oc, colorInt: oc, present: count > 0, other: true,
        });
    }
    return out;
}
/**
 * Palette categories of a dataset / filtered dataset:
 *   getPointCloudCategories(dataset) -> [{index,color,hex,rgba,count,key,colorInt,present,other?}]
 * `index` matches exact.cats (0..paletteSize-1; synthetic "other" is last). Filtered
 * datasets keep the parent bin index space, so excluded categories are still listed
 * with count 0. counts always sum to dataset.n.
 */
function getPointCloudCategories(dataset) {
    return buildCategoryList(dataset);
}
function normalizeCategorySelection(categories, numBins) {
    if (categories == null || categories === "all")
        return null;
    let arr;
    if (typeof categories === "number")
        arr = [categories];
    else if (typeof categories === "object" && categories !== null && typeof categories[Symbol.iterator] === "function")
        arr = Array.from(categories);
    else
        throw new TypeError("point-cloud: categories must be an array of palette bin indices (or null/undefined for all)");
    const allowed = new Uint8Array(numBins);
    let count = 0;
    const sorted = [];
    for (const raw of arr) {
        const i = Number(raw);
        if (Number.isInteger(i) && i >= 0 && i < numBins && !allowed[i]) {
            allowed[i] = 1;
            count++;
            sorted.push(i);
        }
    }
    sorted.sort((a, b) => a - b);
    return { allowed, count, sorted, requested: arr.length };
}
function normalizeWorldRect(r) {
    if (r == null)
        return null;
    let minX, minY, maxX, maxY;
    if (Array.isArray(r)) {
        if (r.length < 4)
            throw new TypeError("point-cloud: worldRect array must be [minX,minY,maxX,maxY]");
        minX = Number(r[0]);
        minY = Number(r[1]);
        maxX = Number(r[2]);
        maxY = Number(r[3]);
    }
    else if (typeof r === "object") {
        if (Number.isFinite(Number(r.width)) && Number.isFinite(Number(r.height))) {
            minX = Number.isFinite(Number(r.x)) ? Number(r.x) : Number(r.minX ?? 0);
            minY = Number.isFinite(Number(r.y)) ? Number(r.y) : Number(r.minY ?? 0);
            maxX = minX + Number(r.width);
            maxY = minY + Number(r.height);
        }
        else {
            minX = Number(r.minX);
            minY = Number(r.minY);
            maxX = Number(r.maxX);
            maxY = Number(r.maxY);
        }
    }
    else
        throw new TypeError("point-cloud: worldRect must be {minX,minY,maxX,maxY} or {x,y,width,height}");
    if (![minX, minY, maxX, maxY].every(Number.isFinite))
        throw new TypeError("point-cloud: worldRect has non-finite values");
    if (minX > maxX) {
        const t = minX;
        minX = maxX;
        maxX = t;
    }
    if (minY > maxY) {
        const t = minY;
        minY = maxY;
        maxY = t;
    }
    return { minX, minY, maxX, maxY };
}
function layoutFromDataset(dataset) {
    const m = dataset.meta || {};
    const div = clamp(Math.floor(m.tileDivisions ?? 64), 1, 128);
    if (Number.isFinite(m.tileSize) && Number.isFinite(m.tilesX) && Number.isFinite(m.tilesY)) {
        return {
            tileSize: m.tileSize, tilesX: m.tilesX, tilesY: m.tilesY,
            tileCount: m.tileCount ?? m.tilesX * m.tilesY, divisions: div,
        };
    }
    return tileLayout(dataset.bounds, dataset.span || Math.max(dataset.bounds.width, dataset.bounds.height) || 1, { tileDivisions: div });
}
/**
 * filterPointCloud(dataset, categories, opts) -> new dataset with the points whose
 * exact.cats bin is in `categories` (array of bin indices from exact.cats /
 * getPointCloudCategories; null/undefined = all -> returns the SAME dataset).
 *
 * Semantics of the returned subset dataset:
 *   * bounds, span, lodCells (same cell values / same LOD grid), tile grid
 *     (tileSize/tilesX/tilesY/tileCount) and hit grid (cols/rows) are preserved.
 *   * exact.pos/colors/cats/origin are tile-sorted in the original relative order;
 *     exact.origin is remapped to the ORIGINAL INPUT sourceIndex (base exact.origin),
 *     also for chained filters.
 *   * exact.cats keeps the parent palette bin index space; palette/colorStats keep
 *     all bins (excluded -> count 0), other stays last; filtered counts are exact.
 *   * lod layers are recomputed with the same cells/jitter/palette bins; LOD counts
 *     sum to the subset n, LOD chunks are exact; fidelity is recomputed.
 *   * hit index is rebuilt for the subset; the hit grid geometry is unchanged.
 *   * categories=[] yields a 0-point dataset (grid/bounds/palette retained).
 *   * opts.onProgress({phase,fraction}) phases: filterSelect, filterSort, filterHit,
 *     filterLod, filterDone; fraction monotonic 0..1.
 */
function filterPointCloud(dataset, categories, opts = {}) {
    if (!dataset || !dataset.exact)
        throw new TypeError("filterPointCloud: dataset required");
    const tStart = now();
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
    const report = (phase, fraction, extra = {}) => {
        if (!onProgress)
            return;
        try {
            onProgress({ phase, fraction: clamp(fraction, 0, 1), ...extra });
        }
        catch { /* ignore UI errors */ }
    };
    const { palette, hasOther, numBins } = binsInfo(dataset);
    const sel = normalizeCategorySelection(categories, numBins);
    if (sel === null)
        return dataset;
    report("filterSelect", 0);
    const cats = getExactCats(dataset);
    const n = dataset.n || 0;
    const allowed = sel.allowed;
    const counts = new Uint32Array(numBins);
    let nSel = 0;
    for (let i = 0; i < n; i++) {
        const c = cats[i];
        if (c < numBins && allowed[c]) {
            counts[c]++;
            nSel++;
        }
    }
    report("filterSelect", 0.15);
    // covers every point (also the n=0 case) -> "all" is the original dataset
    if (nSel === n)
        return dataset;
    const tSel = now();
    const bounds = { ...dataset.bounds };
    const span = dataset.span || Math.max(bounds.width, bounds.height) || 1;
    const layout = layoutFromDataset(dataset);
    const baseOrigin = dataset.exact.origin;
    const basePos = dataset.exact.pos;
    const baseColors = dataset.exact.colors;
    const selPos = new Float32Array(nSel * 2);
    const selColors = new Uint8Array(nSel * 4);
    const selCats = new Uint8Array(nSel);
    const selOrigin = new Uint32Array(nSel);
    let j = 0;
    for (let i = 0; i < n; i++) {
        const c = cats[i];
        if (!allowed[c])
            continue;
        selPos[2 * j] = basePos[2 * i];
        selPos[2 * j + 1] = basePos[2 * i + 1];
        selColors[4 * j] = baseColors[4 * i];
        selColors[4 * j + 1] = baseColors[4 * i + 1];
        selColors[4 * j + 2] = baseColors[4 * i + 2];
        selColors[4 * j + 3] = baseColors[4 * i + 3];
        selCats[j] = c;
        selOrigin[j] = baseOrigin ? baseOrigin[i] : i;
        j++;
    }
    const selectMs = now() - tSel;
    const tSort = now();
    const sorted = tileSort(selPos, selColors, selCats, nSel, bounds, layout, selOrigin);
    const exact = {
        kind: "exact", n: nSel, pos: sorted.pos, colors: sorted.colors, cats: sorted.cats,
        origin: sorted.origin, chunks: sorted.chunks,
    };
    const tileSortMs = now() - tSort;
    report("filterSort", 0.35);
    const tHit = now();
    const hit = buildHitIndex(exact.pos, nSel, bounds, dataset.hit?.cols ?? dataset.meta?.hitDivisions ?? 64);
    const hitMs = now() - tHit;
    report("filterHit", 0.45);
    // same LOD grid as the parent; aggregate with the parent's palette/bin space.
    const cells = Array.isArray(dataset.lodCells) && dataset.lodCells.length
        ? dataset.lodCells.slice()
        : (dataset.lod || []).map((l) => l.cell);
    const jitter = dataset.meta?.lodJitter == null ? 0.35 : Number(dataset.meta.lodJitter);
    const binRgba = palette.map((p) => (Array.isArray(p.rgba) ? p.rgba : unpackRgba(p.color >>> 0)));
    if (hasOther)
        binRgba.push(unpackRgba(dataset.otherColor >>> 0));
    const pal = { bins: numBins, hasOther, binRgba };
    const lod = [];
    const lodPerLevel = [];
    const tLod = now();
    for (let li = 0; li < cells.length; li++) {
        const a = now();
        const res = aggregateLevel(exact, exact.cats, nSel, bounds, layout, cells[li], { lodJitter: jitter }, pal);
        const b = now();
        lod.push(res.layer);
        lodPerLevel.push({ cell: cells[li], ms: b - a, count: res.layer.n, chunks: res.layer.chunks.length });
        report("filterLod", 0.45 + 0.55 * ((li + 1) / Math.max(1, cells.length)), { level: li, levels: cells.length, cell: cells[li] });
    }
    const lodMs = now() - tLod;
    // palette / colorStats: same bin order, counts recomputed for the subset.
    const newPalette = palette.map((p, i) => ({ ...p, count: counts[i] }));
    const otherCount = hasOther ? counts[palette.length] : 0;
    const otherColor = dataset.otherColor >>> 0;
    const colorStats = newPalette.map((p) => ({ color: p.color, rgba: p.rgba, hex: p.hex, count: p.count }));
    if (hasOther) {
        const rgba = unpackRgba(otherColor);
        colorStats.push({ color: otherColor, rgba, hex: rgbaToHex(rgba[0], rgba[1], rgba[2], rgba[3]), count: otherCount, other: true });
    }
    const paletteKeys = dataset.paletteKeys ? dataset.paletteKeys.slice() : palette.map((p) => p.color);
    const timings = {
        selectMs, tileSortMs, hitMs, lodMs, lodPerLevel,
        filterMs: now() - tStart, totalMs: now() - tStart,
    };
    let bytes = 0;
    const byteParts = {};
    const addBytes = (name, v) => { const b = v.byteLength || 0; byteParts[name] = (byteParts[name] || 0) + b; bytes += b; };
    addBytes("exactPos", exact.pos);
    addBytes("exactColors", exact.colors);
    addBytes("exactCats", exact.cats);
    addBytes("exactOrigin", exact.origin);
    addBytes("hitIndex", hit.idx);
    addBytes("hitStart", hit.start);
    for (const l of lod) {
        addBytes("lodPos", l.pos);
        addBytes("lodColors", l.colors);
        addBytes("lodCounts", l.counts);
    }
    byteParts.total = bytes;
    report("filterDone", 1);
    return {
        version: POINT_CLOUD_VERSION,
        n: nSel,
        count: nSel,
        bounds,
        span,
        exact,
        lod,
        lodCells: lod.map((l) => l.cell),
        hit,
        palette: newPalette,
        paletteKeys,
        otherColor,
        otherCount,
        colorStats,
        uniqueColors: dataset.uniqueColors ?? palette.length,
        paletteSize: palette.length,
        colorMode: dataset.colorMode,
        fidelity: lod.map((l) => ({ cell: l.cell, ...l.fidelity })),
        timings,
        bytes: byteParts,
        meta: {
            ...(dataset.meta || {}),
            filtered: true,
            filterCategories: sel.sorted.slice(),
            filterSourceN: dataset.n,
            hasOther,
            cats: "paletteBin",
        },
        filter: { categories: sel.sorted.slice(), sourceN: dataset.n, count: nSel, ms: timings.filterMs },
    };
}
/**
 * queryPointCloud(dataset, {categories?, worldRect?, where?, limit=100, offset=0})
 *
 * Linear exact-layer scan (N points; no per-point object allocation unless where is
 * supplied). Result:
 *   {count, total, points, categories, tookMs, checked, scanned, limit, offset,
 *    filterCategories}
 *   count     = points.length on this page (after offset/limit)
 *   total     = all matching points (before offset/limit)
 *   checked   = exact points inspected (N normally; 0 for short-circuit empty categories)
 *   categories= histogram over ALL matches, same shape as getPointCloudCategories
 *               (all bins; count = match count; sum == total)
 *   points    = first page in dataset internal (tile) order:
 *               {index, sourceIndex, x, y, rgba, color, category, r,g,b,a,colorInt,hex}
 *               color/rgba are the point's EXACT per-point RGBA (other bucket too);
 *               category is its exact.cats bin index.
 *   where(pointInfo): receives a REUSED object (do not retain it):
 *               {index,sourceIndex,x,y,category,cat,r,g,b,a,colorInt,
 *                color,hex,rgba (lazy getters, exact point colour),
 *                categoryColor,categoryKey (palette bin representative)}
 *   `categories` filters by bin index array (null/undefined = all, [] = none).
 *   `worldRect`: {minX,minY,maxX,maxY} | {x,y,width,height} | [minX,minY,maxX,maxY].
 *   `where` runs after the cheap category/worldRect filters.
 */
function queryPointCloud(dataset, options = {}) {
    const t0 = now();
    const infoBins = binsInfo(dataset);
    const palette = infoBins.palette;
    const hasOther = infoBins.hasOther;
    const numBins = infoBins.numBins;
    let sel;
    try {
        sel = normalizeCategorySelection(options.categories, numBins);
    }
    catch (err) {
        throw err;
    }
    let worldRect;
    try {
        worldRect = normalizeWorldRect(options.worldRect);
    }
    catch (err) {
        throw err;
    }
    const n = dataset?.exact?.n > 0 ? dataset.n : 0;
    let limit = options.limit === undefined ? 100 : Number(options.limit);
    if (Number.isNaN(limit) || limit < 0)
        limit = 0;
    if (limit === Infinity)
        limit = n;
    limit = Math.max(0, Math.min(n, Math.floor(limit)));
    let offset = options.offset === undefined ? 0 : Number(options.offset);
    if (!Number.isFinite(offset) || offset < 0)
        offset = 0;
    offset = Math.floor(offset);
    const where = typeof options.where === "function" ? options.where : null;
    const filterCategories = sel ? sel.sorted.slice() : null;
    const baseResult = (points, total, matchCounts, checked) => ({
        count: points.length,
        total,
        points,
        categories: buildCategoryList(dataset, matchCounts),
        tookMs: now() - t0,
        checked,
        scanned: checked,
        limit,
        offset,
        filterCategories,
    });
    if (n === 0 || (sel && sel.count === 0)) {
        return baseResult([], 0, new Uint32Array(numBins), 0);
    }
    const exact = dataset.exact;
    const cats = getExactCats(dataset);
    const pos = exact.pos;
    const colors = exact.colors;
    const origin = exact.origin;
    const allowed = sel ? sel.allowed : null;
    const matchCounts = new Uint32Array(numBins);
    const points = [];
    let total = 0;
    // palette representatives for where()'s cheap category fields (hex + packed key)
    const catHex = new Array(numBins);
    const catKey = new Array(numBins);
    for (let i = 0; i < palette.length; i++) {
        catKey[i] = palette[i].color >>> 0;
        catHex[i] = palette[i].hex || rgbaToHex(palette[i].rgba[0], palette[i].rgba[1], palette[i].rgba[2], palette[i].rgba[3]);
    }
    if (hasOther) {
        const oc = dataset.otherColor >>> 0;
        const or = unpackRgba(oc);
        catKey[palette.length] = oc;
        catHex[palette.length] = rgbaToHex(or[0], or[1], or[2], or[3]);
    }
    let info = null;
    const hexCache = new Map();
    if (where) {
        info = new QueryPointInfo(hexCache);
    }
    const x0 = worldRect ? worldRect.minX : -Infinity;
    const x1 = worldRect ? worldRect.maxX : Infinity;
    const y0 = worldRect ? worldRect.minY : -Infinity;
    const y1 = worldRect ? worldRect.maxY : Infinity;
    const cap = limit;
    if (where) {
        for (let i = 0; i < n; i++) {
            const c = cats[i];
            if (allowed && !allowed[c])
                continue;
            const x = pos[2 * i], y = pos[2 * i + 1];
            if (x < x0 || x > x1 || y < y0 || y > y1)
                continue;
            const o = 4 * i;
            const r = colors[o], g = colors[o + 1], b = colors[o + 2], a = colors[o + 3];
            info.index = i;
            info.sourceIndex = origin ? origin[i] : i;
            info.x = x;
            info.y = y;
            info.category = c;
            info.cat = c;
            info.r = r;
            info.g = g;
            info.b = b;
            info.a = a;
            info.colorInt = packRgba(r, g, b, a);
            info.categoryColor = catHex[c] || "";
            info.categoryKey = catKey[c] || 0;
            if (!where(info))
                continue;
            matchCounts[c]++;
            total++;
            if (total > offset && points.length < cap) {
                const hex = cachedHex(hexCache, r, g, b, a);
                points.push({
                    index: i, sourceIndex: origin ? origin[i] : i, x, y,
                    rgba: [r, g, b, a], color: hex, category: c,
                    r, g, b, a, colorInt: packRgba(r, g, b, a), hex,
                });
            }
        }
    }
    else {
        for (let i = 0; i < n; i++) {
            const c = cats[i];
            if (allowed && !allowed[c])
                continue;
            const x = pos[2 * i], y = pos[2 * i + 1];
            if (x < x0 || x > x1 || y < y0 || y > y1)
                continue;
            matchCounts[c]++;
            total++;
            if (total > offset && points.length < cap) {
                const o = 4 * i;
                const r = colors[o], g = colors[o + 1], b = colors[o + 2], a = colors[o + 3];
                const hex = cachedHex(hexCache, r, g, b, a);
                points.push({
                    index: i, sourceIndex: origin ? origin[i] : i, x, y,
                    rgba: [r, g, b, a], color: hex, category: c,
                    r, g, b, a, colorInt: packRgba(r, g, b, a), hex,
                });
            }
        }
    }
    return baseResult(points, total, matchCounts, n);
}

// Doodle — WebGL2 read-only point-cloud renderer (instanced SDF quads + LOD).
//
// Public API (used by doodle.js / the Doodle facade):
//
//   const r = new PointCloudRenderer(canvas, {
//     pointSize: 4, density: true, densityK: 0.2, densityMax: 2,
//     lodThresholdPx: 13, lod: true,            // lod:false -> start in exact mode
//     rings: true,                                // optional hover/selection rings
//     onContextLost, onContextRestored
//   })
//   r.resize(cssW, cssH, dpr)
//   r.setCamera(cam)          // affine {m00,m01,m10,m11,tx,ty} from camera.js (cameraFromOsd)
//   const up = r.setDataset(dataset)   // -> {uploadMs, gpuBytes, ...}; re-uploads after context restore
//   r.setMode("auto" | "exact")        // auto = LOD + hysteresis; exact = full point layer
//   r.setPointSize(px); r.setDensity(bool); r.setLodThreshold(px)
//   const stats = r.render()
//   r.getState(); r.pick(cssX, cssY, hitRadiusCss); r.clear(); r.destroy()
//
// Additions beyond the minimum interface (optional, harmless):
//   r.setHover(index|null), r.setSelection(index|null) — draw 1-2 SDF ring quads
//   r.isContextLost(), r.getLastStats(), PointCloudRenderer.isSupported()
//
// Design:
//   * every point = one instanced quad; fragment shader draws an analytic SDF circle
//     with a 1 device-px coverage ramp (no MSAA, no sprite texture). CSS diameter is
//     converted to device pixels by uDpr, so DPR2 is crisp.
//   * one VBO set per layer (pos Float32x2, colour Uint8x4, count Uint16 for LOD),
//     STATIC_DRAW, uploaded once. No per-frame bufferData/bufferSubData; frames only
//     set a mat3 + uniform numbers and per-run attribute offsets.
//   * every layer is split into span-relative tiles (64×64 = 4096 chunks at 1M);
//     per frame we cull chunks against the world AABB of the viewport (+ point radius
//     margin) and merge consecutive visible chunks into draw runs. At home all chunks
//     are visible -> 1 draw call; at 8x/16x only a few tiles are drawn.
//   * LOD selection: coarsest level whose cell*scale <= lodThreshold, else exact.
//     Hysteresis: leave a level when cell*scale > 1.25*T; go coarser only when the
//     coarser cell*scale <= 0.8*T. resetSelection() picks directly by T.
//   * camera is a general affine (rotation / flip from cameraFromOsd); culling uses
//     the world AABB of the 4 viewport corners and cssToWorld/pick use the same
//     inverse, so selection works under rotation/flip.
//   * WebGL context loss: preventDefault on lost; on restored recompile programs,
//     recreate VAOs and re-upload the current dataset, then render once.
const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec4 aColor;
layout(location=2) in float aCount;
uniform mat3 uMat;        // world px -> CSS px
uniform vec2 uResolution; // CSS px
uniform float uDpr;
uniform float uDiameter;  // base diameter, CSS px
uniform float uDensityK;
uniform float uDensityMax;
out vec2 vLocal;          // device-px offset from the point centre
out vec4 vColor;
out float vRadius;        // device px
void main() {
  vec3 sp = uMat * vec3(aPos, 1.0);
  float mul = clamp(1.0 + uDensityK * log2(max(aCount, 1.0)), 1.0, uDensityMax);
  float radius = uDiameter * mul * 0.5 * uDpr;
  float halfExtent = radius + 1.0; // 1 device px AA padding
  vLocal = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0) * halfExtent;
  vRadius = radius;
  vColor = aColor;
  vec2 screenPx = sp.xy * uDpr + vLocal;
  vec2 ndc = screenPx / (uResolution * uDpr) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`;
const FRAG = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vColor;
in float vRadius;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float cover = clamp(vRadius + 0.5 - d, 0.0, 1.0);
  if (cover <= 0.0) discard;
  float a = vColor.a * cover;
  outColor = vec4(vColor.rgb * a, a); // premultiplied
}`;
const RING_VERT = `#version 300 es
precision highp float;
uniform mat3 uMat;
uniform vec2 uResolution;
uniform float uDpr;
uniform vec2 uCenter;
uniform float uOuter;   // CSS px
uniform float uThick;   // CSS px
out vec2 vLocal;
out float vOuterPx;
out float vThickPx;
void main() {
  vec3 sp = uMat * vec3(uCenter, 1.0);
  float outerPx = uOuter * uDpr;
  float halfExtent = outerPx + 1.0;
  vOuterPx = outerPx;
  vThickPx = uThick * uDpr;
  vLocal = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0) * halfExtent;
  vec2 screenPx = sp.xy * uDpr + vLocal;
  vec2 ndc = screenPx / (uResolution * uDpr) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`;
const RING_FRAG = `#version 300 es
precision highp float;
uniform vec4 uColor;
in vec2 vLocal;
in float vOuterPx;
in float vThickPx;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float mid = vOuterPx - vThickPx * 0.5;
  float halfT = vThickPx * 0.5;
  float cover = clamp(halfT + 0.5 - abs(d - mid), 0.0, 1.0);
  if (cover <= 0.0) discard;
  float a = uColor.a * cover;
  outColor = vec4(uColor.rgb * a, a);
}`;
function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error("PointCloudRenderer shader compile failed: " + log);
    }
    return sh;
}
function link(gl, vsSrc, fsSrc) {
    const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(p);
        gl.deleteProgram(p);
        throw new Error("PointCloudRenderer program link failed: " + log);
    }
    return p;
}
function normalizeMode(mode) {
    if (mode === true)
        return "auto";
    if (mode === false)
        return "exact";
    const m = String(mode == null ? "" : mode).toLowerCase();
    if (m === "exact" || m === "full" || m === "all")
        return "exact";
    return "auto";
}
function clampNum(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n))
        return fallback;
    return n < lo ? lo : n > hi ? hi : n;
}
class PointCloudRenderer {
    /** True if this browser can create a WebGL2 context (safe to call in a try/catch). */
    static isSupported() {
        try {
            if (typeof document === "undefined")
                return false;
            const c = document.createElement("canvas");
            return !!c.getContext("webgl2");
        }
        catch {
            return false;
        }
    }
    constructor(canvas, opts = {}) {
        if (!canvas || typeof canvas.getContext !== "function") {
            throw new TypeError("PointCloudRenderer requires a canvas element");
        }
        this.canvas = canvas;
        this.opts = { ...opts };
        this.pointSize = clampNum(opts.pointSize ?? 4, 1, 64, 4);
        this.density = opts.density !== false;
        this.densityK = clampNum(opts.densityK ?? 0.2, 0, 2, 0.2);
        this.densityMax = clampNum(opts.densityMax ?? 2, 1, 8, 2);
        this.lodThreshold = clampNum(opts.lodThreshold ?? opts.lodThresholdPx ?? 13, 1, 512, 13);
        this.hystIn = clampNum(opts.hystIn ?? 1.25, 1, 3, 1.25);
        this.hystOut = clampNum(opts.hystOut ?? 0.8, 0.05, 1, 0.8);
        this.mode = opts.mode != null ? normalizeMode(opts.mode) : (opts.lod === false ? "exact" : "auto");
        this.rings = opts.rings !== false;
        this._destroyed = false;
        this._lost = false;
        this._contextLostCount = 0;
        this._contextRestoredCount = 0;
        this._lastError = null;
        this.cssW = 0;
        this.cssH = 0;
        this.dpr = 1;
        this.pixelW = canvas.width || 1;
        this.pixelH = canvas.height || 1;
        this.camera = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 };
        this._scale = 1;
        this.dataset = null;
        this._gpuLayers = [];
        this._layerGpu = new Map();
        this._upload = null;
        this._selLevel = -2; // -2 fresh (direct by T) | -1 exact | >=0 index in dataset.lod
        this.activeLevel = -1;
        this.activeKind = "none";
        this.activeCell = 0;
        this.hoverIndex = -1;
        this.selectionIndex = -1;
        this.lastStats = null;
        const gl = canvas.getContext("webgl2", {
            alpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: true,
            preserveDrawingBuffer: opts.preserveDrawingBuffer === true,
            powerPreference: opts.powerPreference || "high-performance",
            desynchronized: false,
        });
        if (!gl)
            throw new Error("PointCloudRenderer: WebGL2 context unavailable");
        this.gl = gl;
        this._onLost = (e) => {
            try {
                e.preventDefault();
            }
            catch { /* ignore */ }
            this._lost = true;
            this._contextLostCount++;
            try {
                this.opts.onContextLost?.(e);
            }
            catch { /* ignore */ }
        };
        this._onRestored = (e) => {
            this._lost = false;
            this._contextRestoredCount++;
            try {
                this._initGL();
                if (this.dataset)
                    this._uploadAll(true);
                if (this.opts.autoRenderOnRestore !== false && this.dataset)
                    this.render();
                try {
                    this.opts.onContextRestored?.(e, this.getState());
                }
                catch { /* ignore */ }
            }
            catch (err) {
                this._lastError = String(err?.message || err);
                try {
                    this.opts.onContextError?.(err);
                }
                catch { /* ignore */ }
            }
        };
        canvas.addEventListener("webglcontextlost", this._onLost);
        canvas.addEventListener("webglcontextrestored", this._onRestored);
        this._initGL();
    }
    // ------------------------------------------------------------------ GL init
    _initGL() {
        const gl = this.gl;
        this.program = link(gl, VERT, FRAG);
        this._u = {
            mat: gl.getUniformLocation(this.program, "uMat"),
            res: gl.getUniformLocation(this.program, "uResolution"),
            dpr: gl.getUniformLocation(this.program, "uDpr"),
            dia: gl.getUniformLocation(this.program, "uDiameter"),
            dk: gl.getUniformLocation(this.program, "uDensityK"),
            dm: gl.getUniformLocation(this.program, "uDensityMax"),
        };
        this.ringProgram = link(gl, RING_VERT, RING_FRAG);
        this._ur = {
            mat: gl.getUniformLocation(this.ringProgram, "uMat"),
            res: gl.getUniformLocation(this.ringProgram, "uResolution"),
            dpr: gl.getUniformLocation(this.ringProgram, "uDpr"),
            center: gl.getUniformLocation(this.ringProgram, "uCenter"),
            outer: gl.getUniformLocation(this.ringProgram, "uOuter"),
            thick: gl.getUniformLocation(this.ringProgram, "uThick"),
            color: gl.getUniformLocation(this.ringProgram, "uColor"),
        };
        this.ringVao = gl.createVertexArray();
        this._gpuLayers = [];
        this._layerGpu = new Map();
        gl.vertexAttrib1f(2, 1.0); // generic aCount for the exact layer (no count attribute)
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        this.gpuInfo = {
            vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
            renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            version: gl.getParameter(gl.VERSION),
            maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
        };
    }
    _disposeLayers() {
        const gl = this.gl;
        if (gl && !this._lost && !this._destroyed) {
            try {
                for (const g of this._gpuLayers) {
                    if (g.vao)
                        gl.deleteVertexArray(g.vao);
                    for (const b of g.buffers)
                        gl.deleteBuffer(b);
                }
            }
            catch { /* context may be gone */ }
        }
        this._gpuLayers = [];
        this._layerGpu = new Map();
    }
    // ------------------------------------------------------------ public sizing
    /** Set CSS size and backing store. Canvas CSS size itself is owned by the caller. */
    resize(cssW, cssH, dpr) {
        if (this._destroyed)
            return this;
        const cw = Math.max(1, Math.round(Number(cssW) || 0)) || 1;
        const ch = Math.max(1, Math.round(Number(cssH) || 0)) || 1;
        const pd = clampNum(dpr == null ? 1 : dpr, 0.5, 4, 1);
        const pw = Math.max(1, Math.round(cw * pd));
        const ph = Math.max(1, Math.round(ch * pd));
        this.cssW = cw;
        this.cssH = ch;
        this.dpr = pd;
        this.pixelW = pw;
        this.pixelH = ph;
        if (this.canvas.width !== pw)
            this.canvas.width = pw;
        if (this.canvas.height !== ph)
            this.canvas.height = ph;
        return this;
    }
    /** `cam` is the affine from camera.js: css = M * world + t (rotation / flip included). */
    setCamera(cam) {
        if (!cam || !Number.isFinite(cam.m00) || !Number.isFinite(cam.m11) || !Number.isFinite(cam.tx) || !Number.isFinite(cam.ty)) {
            if (cam == null) {
                this.camera = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 };
                this._scale = 1;
            }
            return this;
        }
        this.camera = {
            m00: cam.m00, m01: cam.m01 ?? 0, m10: cam.m10 ?? 0, m11: cam.m11,
            tx: cam.tx, ty: cam.ty,
        };
        let s = Number(cam.scale);
        if (!(s > 0) || !Number.isFinite(s))
            s = Math.hypot(cam.m00, cam.m10);
        const det = cam.m00 * cam.m11 - (cam.m01 ?? 0) * (cam.m10 ?? 0);
        if (!(s > 0) || !Number.isFinite(s))
            s = Math.sqrt(Math.abs(det));
        this._scale = s > 0 && Number.isFinite(s) ? s : 1;
        return this;
    }
    // ------------------------------------------------------------- dataset upload
    /** Upload a dataset built by buildPointCloud(). Returns {uploadMs, gpuBytes, ...}. */
    setDataset(dataset) {
        if (this._destroyed)
            throw new Error("PointCloudRenderer is destroyed");
        if (dataset == null) {
            this.clear();
            return { uploadMs: 0, submitMs: 0, gpuBytes: 0, bufferCount: 0, vaoCount: 0, chunkCount: 0, layers: [], n: 0, lodLevels: 0 };
        }
        this._disposeLayers();
        this.dataset = dataset;
        this._selLevel = -2;
        this.activeLevel = -1;
        this.activeKind = "none";
        this.activeCell = 0;
        this.hoverIndex = -1;
        this.selectionIndex = -1;
        this.lastStats = null;
        return this._uploadAll(true);
    }
    _uploadAll(finish = true) {
        const ds = this.dataset;
        if (!ds || this._lost || this._destroyed) {
            const empty = { uploadMs: 0, submitMs: 0, gpuBytes: 0, bufferCount: 0, vaoCount: 0, chunkCount: 0, layers: [], n: ds?.n ?? 0, lodLevels: ds?.lod?.length ?? 0, pending: true };
            this._upload = empty;
            return empty;
        }
        const gl = this.gl;
        const t0 = performance.now();
        let gpuBytes = 0;
        let bufferCount = 0;
        let vaoCount = 0;
        let chunkCount = 0;
        const layers = [];
        const exact = ds.exact;
        const lod = ds.lod || [];
        const addLayer = (layer, kind) => {
            if (!layer || !layer.chunks || !layer.n)
                return;
            const posBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
            gl.bufferData(gl.ARRAY_BUFFER, layer.pos, gl.STATIC_DRAW);
            const colBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
            gl.bufferData(gl.ARRAY_BUFFER, layer.colors, gl.STATIC_DRAW);
            const buffers = [posBuf, colBuf];
            let cntBuf = null;
            let countBytes = 0;
            if (kind === "lod") {
                // dataset.counts is Uint32 (sum == N exactly); the GPU only needs the density
                // radius, which saturates at count >= 32, so a clamped Uint16 uint16 attribute
                // is lossless for rendering. (Weights in dataset stay Uint32 for tests.)
                const src = layer.counts;
                let gpuCounts;
                if (src instanceof Uint16Array) {
                    gpuCounts = src;
                }
                else {
                    gpuCounts = new Uint16Array(layer.n);
                    for (let i = 0; i < layer.n; i++)
                        gpuCounts[i] = src[i] > 65535 ? 65535 : src[i];
                }
                cntBuf = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, cntBuf);
                gl.bufferData(gl.ARRAY_BUFFER, gpuCounts, gl.STATIC_DRAW);
                buffers.push(cntBuf);
                countBytes = gpuCounts.byteLength;
            }
            const vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
            gl.vertexAttribDivisor(0, 1);
            gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, 0);
            gl.vertexAttribDivisor(1, 1);
            if (cntBuf) {
                gl.bindBuffer(gl.ARRAY_BUFFER, cntBuf);
                gl.enableVertexAttribArray(2);
                gl.vertexAttribPointer(2, 1, gl.UNSIGNED_SHORT, false, 2, 0);
                gl.vertexAttribDivisor(2, 1);
            }
            gl.bindVertexArray(null);
            const g = { layer, kind, posBuf, colBuf, cntBuf, vao, buffers };
            this._gpuLayers.push(g);
            this._layerGpu.set(layer, g);
            gpuBytes += layer.pos.byteLength + layer.colors.byteLength + countBytes;
            bufferCount += buffers.length;
            vaoCount++;
            chunkCount += layer.chunks.length;
            layers.push({ kind, cell: layer.cell || 0, points: layer.n, chunks: layer.chunks.length, gpuBytes: layer.pos.byteLength + layer.colors.byteLength + countBytes });
        };
        addLayer(exact, "exact");
        for (const l of lod)
            addLayer(l, "lod");
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        const submitMs = performance.now() - t0;
        if (finish) {
            try {
                gl.finish();
            }
            catch { /* ignore */ }
        }
        const uploadMs = performance.now() - t0;
        this._upload = { uploadMs, submitMs, gpuBytes, bufferCount, vaoCount, chunkCount, layers, n: ds.n, lodLevels: lod.length };
        return this._upload;
    }
    // ------------------------------------------------------------------ options
    setMode(mode) {
        this.mode = normalizeMode(mode);
        this._selLevel = -2;
        return this;
    }
    setPointSize(px) {
        this.pointSize = clampNum(px, 1, 64, this.pointSize);
        return this;
    }
    setDensity(enabled) {
        this.density = !!enabled;
        return this;
    }
    setLodThreshold(px) {
        this.lodThreshold = clampNum(px, 1, 512, this.lodThreshold);
        this._selLevel = -2;
        return this;
    }
    setHover(index) {
        this.hoverIndex = Number.isInteger(index) && index >= 0 ? index : -1;
        return this;
    }
    setSelection(index) {
        this.selectionIndex = Number.isInteger(index) && index >= 0 ? index : -1;
        return this;
    }
    resetSelection() {
        this._selLevel = -2;
        return this;
    }
    _chooseLevel(scale) {
        const levels = this.dataset?.lod;
        if (!levels || !levels.length)
            return -1;
        const T = this.lodThreshold;
        const cur = this._selLevel;
        if (cur === -2) {
            // fresh / explicit reset: coarsest level whose cell <= T, else exact
            for (let i = 0; i < levels.length; i++)
                if (levels[i].cell * scale <= T)
                    return i;
            return -1;
        }
        if (cur < 0) {
            // currently exact: only switch to LOD when a (coarser) cell is <= 0.8T
            for (let i = 0; i < levels.length; i++)
                if (levels[i].cell * scale <= T * this.hystOut)
                    return i;
            return -1;
        }
        if (cur >= levels.length)
            return -1;
        if (levels[cur].cell * scale > T * this.hystIn) {
            for (let i = 0; i < levels.length; i++)
                if (levels[i].cell * scale <= T)
                    return i;
            return -1;
        }
        for (let i = 0; i < cur; i++)
            if (levels[i].cell * scale <= T * this.hystOut)
                return i;
        return cur;
    }
    // ------------------------------------------------------------------ picking
    /** Nearest exact point to a CSS-pixel position. Returns null if none in radius. */
    pick(cssX, cssY, hitRadiusCss = 10) {
        if (this._destroyed || this._lost || !this.dataset || !(this.dataset.n > 0))
            return null;
        const w = cssToWorld$1(this.camera, cssX, cssY);
        const radiusCss = clampNum(hitRadiusCss, 0.5, 200, Math.max(10, this.pointSize * 2.2));
        const rw = radiusCss / (this._scale || 1);
        const hit = pickPoint(this.dataset, w.x, w.y, rw);
        if (!hit)
            return null;
        return { ...hit, distCss: hit.distance * (this._scale || 1), hitRadiusCss: radiusCss };
    }
    // ------------------------------------------------------------------ rendering
    _viewWorldRect() {
        const W = this.cssW || this.pixelW || 1;
        const H = this.cssH || this.pixelH || 1;
        const corners = [[0, 0], [W, 0], [W, H], [0, H]];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [sx, sy] of corners) {
            const w = cssToWorld$1(this.camera, sx, sy);
            if (w.x < minX)
                minX = w.x;
            if (w.x > maxX)
                maxX = w.x;
            if (w.y < minY)
                minY = w.y;
            if (w.y > maxY)
                maxY = w.y;
        }
        return { minX, minY, maxX, maxY };
    }
    _baseStats() {
        return {
            rendered: false,
            kind: "none",
            level: -1,
            cell: 0,
            instances: 0,
            visibleChunks: 0,
            totalChunks: 0,
            chunksDrawn: 0,
            runs: 0,
            drawCalls: 0,
            pointDrawCalls: 0,
            ringDraws: 0,
            layerPoints: 0,
            totalPoints: this.dataset?.n ?? 0,
            mode: this.mode,
            zoom: null,
            dpr: this.dpr,
            cssW: this.cssW,
            cssH: this.cssH,
            pixelW: this.pixelW,
            pixelH: this.pixelH,
            contextLost: this._lost,
            renderMs: 0,
            viewRect: null,
            cullRect: null,
        };
    }
    /** Draw one frame. Returns a stats object (also kept as lastStats / getState()). */
    render() {
        const t0 = performance.now();
        const base = this._baseStats();
        if (this._destroyed || !this.gl)
            return { ...base, renderMs: performance.now() - t0 };
        const gl = this.gl;
        if (this._lost)
            return { ...base, contextLost: true, renderMs: performance.now() - t0 };
        const pw = Math.max(1, this.pixelW || 1);
        const ph = Math.max(1, this.pixelH || 1);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, pw, ph);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const ds = this.dataset;
        if (!ds || !ds.exact) {
            const st = { ...base, rendered: true, renderMs: performance.now() - t0 };
            this.lastStats = st;
            return st;
        }
        const scale = this._scale || 1;
        const lod = ds.lod || [];
        let level = -1;
        if (this.mode === "exact") {
            this._selLevel = -1;
            level = -1;
        }
        else {
            level = this._chooseLevel(scale);
            this._selLevel = level;
        }
        const layer = level < 0 ? ds.exact : lod[level];
        const kind = level < 0 ? "exact" : "lod";
        this.activeLevel = level;
        this.activeKind = kind;
        this.activeCell = kind === "lod" ? layer.cell : 0;
        // world AABB of the viewport + point-radius margin (CSS -> world via scale)
        const rawRect = this._viewWorldRect();
        const maxMul = kind === "lod" && this.density ? this.densityMax : 1;
        const marginCss = this.pointSize * maxMul * 0.5 + 1.5;
        const m = marginCss / scale;
        const cullRect = { minX: rawRect.minX - m, minY: rawRect.minY - m, maxX: rawRect.maxX + m, maxY: rawRect.maxY + m };
        gl.useProgram(this.program);
        gl.uniformMatrix3fv(this._u.mat, false, cameraToMat3(this.camera));
        gl.uniform2f(this._u.res, this.cssW || pw / (this.dpr || 1), this.cssH || ph / (this.dpr || 1));
        gl.uniform1f(this._u.dpr, this.dpr || 1);
        gl.uniform1f(this._u.dia, this.pointSize);
        gl.uniform1f(this._u.dk, this.density ? this.densityK : 0);
        gl.uniform1f(this._u.dm, this.densityMax);
        // cull chunks, then merge consecutive visible chunks into contiguous runs
        const chunks = layer.chunks || [];
        let visibleChunks = 0;
        const use = [];
        for (let i = 0; i < chunks.length; i++) {
            const ch = chunks[i];
            if (ch.maxX < cullRect.minX || ch.minX > cullRect.maxX || ch.maxY < cullRect.minY || ch.minY > cullRect.maxY)
                continue;
            visibleChunks++;
            use.push(ch);
        }
        const runs = [];
        for (let i = 0; i < use.length; i++) {
            const ch = use[i];
            const last = runs.length ? runs[runs.length - 1] : null;
            if (last && last.start + last.count === ch.start)
                last.count += ch.count;
            else
                runs.push({ start: ch.start, count: ch.count });
        }
        let instances = 0;
        let pointDrawCalls = 0;
        const g = this._layerGpu.get(layer);
        if (runs.length && g) {
            gl.bindVertexArray(g.vao);
            for (let i = 0; i < runs.length; i++) {
                const run = runs[i];
                gl.bindBuffer(gl.ARRAY_BUFFER, g.posBuf);
                gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, run.start * 8);
                gl.bindBuffer(gl.ARRAY_BUFFER, g.colBuf);
                gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, run.start * 4);
                if (g.cntBuf) {
                    gl.bindBuffer(gl.ARRAY_BUFFER, g.cntBuf);
                    gl.vertexAttribPointer(2, 1, gl.UNSIGNED_SHORT, false, 2, run.start * 2);
                }
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, run.count);
                pointDrawCalls++;
                instances += run.count;
            }
        }
        gl.bindVertexArray(null);
        // optional hover / selection ring overlay (1-2 quads; never redraws points)
        let ringDraws = 0;
        if (this.rings && ds.exact.n > 0 && (this.selectionIndex >= 0 || this.hoverIndex >= 0)) {
            gl.useProgram(this.ringProgram);
            gl.uniformMatrix3fv(this._ur.mat, false, cameraToMat3(this.camera));
            gl.uniform2f(this._ur.res, this.cssW || pw / (this.dpr || 1), this.cssH || ph / (this.dpr || 1));
            gl.uniform1f(this._ur.dpr, this.dpr || 1);
            gl.bindVertexArray(this.ringVao);
            const pos = ds.exact.pos;
            const n = ds.exact.n;
            const drawRing = (idx, selected) => {
                if (!(idx >= 0 && idx < n))
                    return;
                const x = pos[2 * idx], y = pos[2 * idx + 1];
                const outer = this.pointSize * 0.5 + (selected ? 4.5 : 3.6);
                const thick = selected ? 1.8 : 1.25;
                gl.uniform2f(this._ur.center, x, y);
                gl.uniform1f(this._ur.outer, outer + 1.1);
                gl.uniform1f(this._ur.thick, thick + 1.6);
                gl.uniform4f(this._ur.color, 0.02, 0.03, 0.06, selected ? 0.9 : 0.65);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.uniform1f(this._ur.outer, outer);
                gl.uniform1f(this._ur.thick, thick);
                gl.uniform4f(this._ur.color, 1, 1, 1, selected ? 1 : 0.9);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                ringDraws += 2;
            };
            if (this.hoverIndex >= 0 && this.hoverIndex !== this.selectionIndex)
                drawRing(this.hoverIndex, false);
            if (this.selectionIndex >= 0)
                drawRing(this.selectionIndex, true);
            gl.bindVertexArray(null);
        }
        const fitW = Math.max(1e-9, ds.bounds?.width || 0);
        const fitH = Math.max(1e-9, ds.bounds?.height || 0);
        const fitScale = Math.min((this.cssW || pw) / fitW, (this.cssH || ph) / fitH);
        const stats = {
            ...base,
            rendered: true,
            kind,
            level,
            cell: kind === "lod" ? layer.cell : 0,
            instances,
            visibleChunks,
            totalChunks: chunks.length,
            chunksDrawn: use.length,
            runs: runs.length,
            drawCalls: pointDrawCalls + ringDraws,
            pointDrawCalls,
            ringDraws,
            layerPoints: layer.n,
            totalPoints: ds.n,
            zoom: fitScale > 0 ? scale / fitScale : null,
            viewRect: rawRect,
            cullRect,
            renderMs: performance.now() - t0,
        };
        this.lastStats = stats;
        return stats;
    }
    // --------------------------------------------------------------- state / lifecycle
    getLastStats() {
        return this.lastStats;
    }
    isContextLost() {
        return !!this._lost;
    }
    getState() {
        const st = this.lastStats || null;
        const ds = this.dataset;
        const up = this._upload;
        const state = {
            destroyed: this._destroyed,
            ready: !!ds && !this._lost && !this._destroyed,
            contextLost: !!this._lost,
            contextLostCount: this._contextLostCount,
            contextRestoredCount: this._contextRestoredCount,
            lastError: this._lastError,
            mode: this.mode,
            pointSize: this.pointSize,
            density: this.density,
            densityK: this.densityK,
            densityMax: this.densityMax,
            lodThreshold: this.lodThreshold,
            lodThresholdPx: this.lodThreshold,
            hystIn: this.hystIn,
            hystOut: this.hystOut,
            rings: this.rings,
            cssW: this.cssW,
            cssH: this.cssH,
            dpr: this.dpr,
            pixelW: this.pixelW,
            pixelH: this.pixelH,
            camera: { ...this.camera },
            scale: this._scale,
            activeKind: this.activeKind,
            activeLevel: this.activeLevel,
            activeCell: this.activeCell,
            hoverIndex: this.hoverIndex,
            selectionIndex: this.selectionIndex,
            n: ds?.n ?? 0,
            pointCount: ds?.n ?? 0,
            pointCloudCount: ds?.n ?? 0,
            gpuBytes: up?.gpuBytes ?? 0,
            upload: up,
            gpu: up,
            dataset: ds
                ? {
                    n: ds.n,
                    count: ds.n,
                    bounds: ds.bounds,
                    span: ds.span,
                    lodLevels: ds.lod?.length ?? 0,
                    lodCells: ds.lodCells || [],
                    paletteSize: ds.paletteSize ?? 0,
                    uniqueColors: ds.uniqueColors ?? 0,
                    otherCount: ds.otherCount ?? 0,
                    colorMode: ds.colorMode,
                    colorStats: ds.colorStats || [],
                    fidelity: ds.fidelity || [],
                    timings: ds.timings,
                    bytes: ds.bytes,
                    meta: ds.meta,
                }
                : null,
            lastStats: st,
            stats: st,
            device: this.gpuInfo || null,
        };
        // Convenience: expose last frame fields at the top level too
        // (e.g. getState().instances / .kind / .drawCalls).
        return st ? { ...st, ...state, stats: st, lastStats: st } : state;
    }
    clear() {
        if (this._destroyed)
            return this;
        this._disposeLayers();
        this.dataset = null;
        this._upload = null;
        this.lastStats = null;
        this._selLevel = -2;
        this.activeLevel = -1;
        this.activeKind = "none";
        this.activeCell = 0;
        this.hoverIndex = -1;
        this.selectionIndex = -1;
        if (this.gl && !this._lost) {
            try {
                const gl = this.gl;
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.viewport(0, 0, Math.max(1, this.pixelW), Math.max(1, this.pixelH));
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);
            }
            catch { /* ignore */ }
        }
        return this;
    }
    destroy() {
        if (this._destroyed)
            return;
        try {
            this.clear();
        }
        catch { /* ignore */ }
        this._destroyed = true;
        try {
            this.canvas.removeEventListener("webglcontextlost", this._onLost);
            this.canvas.removeEventListener("webglcontextrestored", this._onRestored);
        }
        catch { /* ignore */ }
        try {
            const gl = this.gl;
            if (gl && !this._lost) {
                if (this.ringVao)
                    gl.deleteVertexArray(this.ringVao);
                if (this.program)
                    gl.deleteProgram(this.program);
                if (this.ringProgram)
                    gl.deleteProgram(this.ringProgram);
                const ext = gl.getExtension("WEBGL_lose_context");
                if (ext)
                    ext.loseContext();
            }
        }
        catch { /* ignore */ }
        this.gl = null;
        this.dataset = null;
        this._gpuLayers = [];
        this._layerGpu = new Map();
        this.lastStats = null;
    }
}

// Doodle — main-thread client for the point-cloud Data Worker.
//
//   const client = new PointCloudWorkerClient()              // default module worker
//   const client = new PointCloudWorkerClient({ workerFactory, chunkBytes }) // injectable
//   const ds = await client.build(input, opts, { onProgress, signal })
//   const sub = await client.filter({ categories: [0, 2, 5] }, { onProgress, signal })
//   await client.clear()        // drop worker's retained base dataset (memory release)
//   client.dispose() / client.terminate()
//
// Default worker: new Worker(new URL('./point-cloud-worker.js', import.meta.url), {type:'module'})
// (Vite dev/build understands this literal pattern and compiles the TS worker from
//  source; the library build rewrites this URL to './point-cloud-worker.js' so it
//  matches the worker emitted next to the bundled library.  A bundler config for a
//  library build can also inject workerFactory).
//
// build():
//   * Typed path (chunked streaming): positions is a Float32Array and colors is one of
//     undefined / single color / Uint8Array(3N|4N) / Uint32Array(N).
//     Chunks of `chunkBytes` (default 1 MiB) are COPIED from the caller's buffers
//     (caller keeps ownership), transferred to the worker, and the main thread yields
//     (setTimeout 0) after each chunk so rAF keeps ticking. The worker reassembles,
//     calls buildPointCloud() and keeps the base dataset for filter().
//   * Any other recognized input shape (number[] positions, hex[] colors, other typed
//     arrays, ...) is sent WHOLE (structured clone) to the worker and built there.
//   * No Worker available / worker creation failed -> synchronous main-thread fallback.
//   * Results come back as a structuredClone'd dataset; the clone's buffers are
//     transferred. The worker's retained base is never detached.
//
// filter({categories}, ...):
//   * Runs filterPointCloud() on the worker's retained base (base kept for later
//     filters); same result as calling filterPointCloud(base, categories) on main.
//   * Worker unavailable -> main-thread filter of the last main-built dataset.
//
// clear(): tells the worker to drop its retained base (in-flight chunk builds are
//          cancelled). No-op when there is nothing to drop.
//
// dispose()/terminate(): reject pending operations, terminate the worker, release
//                         references; idempotent. Subsequent calls reject.
//
// Progress events: { kind: 'build'|'filter', phase, fraction, phaseFraction?,
//                    loadedBytes?, totalBytes?, chunkIndex?, chunksTotal?, level?, cell? }
//   fraction is the monotonic 0..1 fraction of the WHOLE operation.
//   build (chunked): prepare(0) -> upload(0..0.12, one event per chunk) ->
//                    parse -> colors -> tileSort -> hit -> lod -> done (0.12..1)
//   build (whole):   prepare(0) -> parse ... done (0..1)
//   filter:          prepare(0) -> filterSelect -> filterSort -> filterHit ->
//                    filterLod -> filterDone (0..1)
//   The client also enforces non-decreasing fraction and suppresses onProgress
//   exceptions so a UI callback cannot break the operation.
const DEFAULT_CHUNK_BYTES = 1 << 20; // 1 MiB per chunk (contract: e.g. 1–2 MB)
const DEFAULT_UPLOAD_SHARE = 0.12;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));
function abortError() {
    try {
        return new DOMException("Aborted", "AbortError");
    }
    catch {
        const e = new Error("Aborted");
        e.name = "AbortError";
        return e;
    }
}
function isSingleColor(v) {
    if (v == null)
        return true;
    if (typeof v === "string" || typeof v === "number")
        return true;
    if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((x) => typeof x === "number"))
        return true;
    if (typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v) && Number.isFinite(v.r) && Number.isFinite(v.g) && Number.isFinite(v.b))
        return true;
    return false;
}
/**
 * Decide between the chunked typed path and the whole-package path.
 * Exposed for tests/diagnostics: returns {kind:'chunked'|'whole', ...}.
 */
function planPointCloudWorkerInput(input, opts = {}) {
    const baseOpts = { ...opts };
    delete baseOpts.onProgress;
    delete baseOpts.signal;
    const isObj = input && typeof input === "object" && !Array.isArray(input) && !ArrayBuffer.isView(input);
    const positions = isObj ? (input.positions ?? input.pos ?? input.points) : input;
    const inputColors = isObj ? (input.colors ?? input.color) : undefined;
    const colorSource = inputColors !== undefined ? inputColors : (opts.colors !== undefined ? opts.colors : opts.color);
    if (!(positions instanceof Float32Array) || (positions.length & 1) !== 0) {
        return { kind: "whole", input, opts: baseOpts };
    }
    const n = positions.length >> 1;
    const chunkOpts = { ...baseOpts };
    let colors = null;
    if (colorSource == null) {
        delete chunkOpts.colors; // buildPointCloud falls back to opts.color / DEFAULT_COLOR
    }
    else if (isSingleColor(colorSource)) {
        chunkOpts.color = colorSource;
        delete chunkOpts.colors;
    }
    else if (colorSource instanceof Uint8Array || colorSource instanceof Uint8ClampedArray) {
        if (colorSource.length === n * 4 || colorSource.length === n * 3) {
            colors = { kind: "u8", totalElements: colorSource.length, source: colorSource };
            delete chunkOpts.colors;
        }
        else
            return { kind: "whole", input, opts: baseOpts };
    }
    else if (colorSource instanceof Uint32Array) {
        if (colorSource.length === n) {
            colors = { kind: "u32", totalElements: n, source: colorSource };
            delete chunkOpts.colors;
        }
        else
            return { kind: "whole", input, opts: baseOpts };
    }
    else {
        return { kind: "whole", input, opts: baseOpts };
    }
    const posBytes = positions.byteLength;
    const colBytes = colors ? colors.source.byteLength : 0;
    return {
        kind: "chunked", n, positions, colors, chunkOpts,
        posBytes, colBytes, totalBytes: posBytes + colBytes,
    };
}
class PointCloudWorkerClient {
    /**
     * @param {object} [options]
     *   workerFactory?: () => Worker-like   (defaults to the Vite-friendly module Worker)
     *   chunkBytes?: number                 (default 1 MiB; 256 KiB..8 MiB clamped)
     *   uploadShare?: number                (default 0.12 of overall progress for chunks)
     */
    constructor(options = {}) {
        this.chunkBytes = Number.isFinite(Number(options.chunkBytes))
            ? Math.max(256 * 1024, Math.min(8 * 1024 * 1024, Math.floor(Number(options.chunkBytes))))
            : DEFAULT_CHUNK_BYTES;
        this.uploadShare = Number.isFinite(Number(options.uploadShare))
            ? clamp01(Number(options.uploadShare))
            : DEFAULT_UPLOAD_SHARE;
        this.worker = null;
        this._workerBroken = false;
        this._workerError = null;
        this._pending = new Map();
        this._seq = 0;
        this._disposed = false;
        this._fallbackBase = null;
        this._onMessage = (ev) => {
            try {
                this._handleMessage(ev && ev.data !== undefined ? ev.data : ev);
            }
            catch (err) {
                this._workerError = err;
            }
        };
        this._onError = (ev) => {
            const msg = ev && (ev.message || ev.error?.message || ev.error) ? String(ev.message || ev.error?.message || ev.error) : "worker error";
            this._workerBroken = true;
            this._workerError = ev?.error || new Error(msg);
            const err = new Error("PointCloudWorkerClient: worker error: " + msg);
            for (const p of [...this._pending.values()]) {
                this._pending.delete(p.id);
                p.cleanup();
                p.promise.catch(() => { });
                p.reject(err);
            }
        };
        this._onMessageError = () => { this._onError({ message: "messageerror (uncloneable message)" }); };
        try {
            if (typeof options.workerFactory === "function")
                this.worker = options.workerFactory();
            else if (typeof Worker !== "undefined") {
                this.worker = new Worker(new URL("./point-cloud-worker.js", import.meta.url), { type: "module" });
            }
        }
        catch (err) {
            this._workerError = err;
            this.worker = null;
        }
        if (this.worker) {
            if (typeof this.worker.addEventListener === "function") {
                this.worker.addEventListener("message", this._onMessage);
                this.worker.addEventListener("error", this._onError);
                this.worker.addEventListener("messageerror", this._onMessageError);
            }
            else {
                this.worker.onmessage = this._onMessage;
                this.worker.onerror = this._onError;
                this.worker.onmessageerror = this._onMessageError;
            }
        }
    }
    // -------------------------------------------------------------- internals
    _post(message, transfer = undefined) {
        if (!this.worker)
            throw new Error("PointCloudWorkerClient: no worker");
        if (transfer && transfer.length)
            this.worker.postMessage(message, transfer);
        else
            this.worker.postMessage(message);
    }
    _usableWorker() {
        return !!this.worker && !this._workerBroken;
    }
    _track(id, kind, onProgress, signal) {
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
        const p = {
            id, kind, promise, signal, lastFraction: -1, settled: false,
            onAbort: null, cleanup: null, emit: null,
            resolve: (v) => { if (p.settled)
                return; p.settled = true; resolve(v); },
            reject: (e) => { if (p.settled)
                return; p.settled = true; reject(e); },
        };
        p.emit = (evt) => {
            let f = Number(evt && evt.fraction);
            if (!Number.isFinite(f))
                f = 0;
            f = clamp01(f);
            if (f < p.lastFraction)
                f = p.lastFraction;
            p.lastFraction = f;
            if (typeof onProgress === "function") {
                try {
                    onProgress({ ...evt, kind, fraction: f });
                }
                catch { /* UI must not break the op */ }
            }
        };
        p.cleanup = () => {
            if (p.onAbort && signal && typeof signal.removeEventListener === "function") {
                try {
                    signal.removeEventListener("abort", p.onAbort);
                }
                catch { /* ignore */ }
            }
            p.onAbort = null;
        };
        this._pending.set(id, p);
        if (signal && typeof signal.addEventListener === "function") {
            p.onAbort = () => {
                if (!this._pending.has(id))
                    return;
                this._pending.delete(id);
                p.cleanup();
                try {
                    this.worker?.postMessage({ type: "cancel", id });
                }
                catch { /* ignore */ }
                p.promise.catch(() => { });
                p.reject(abortError());
            };
            signal.addEventListener("abort", p.onAbort, { once: true });
            if (signal.aborted)
                p.onAbort();
        }
        return p;
    }
    _handleMessage(msg) {
        if (!msg || typeof msg !== "object")
            return;
        if (msg.type === "progress") {
            const p = this._pending.get(msg.id);
            if (p && p.kind !== "clear") {
                const { type: _t, id: _i, kind: _k, ...rest } = msg;
                p.emit(rest);
            }
            return;
        }
        if (msg.type === "result" || msg.type === "error" || msg.type === "cleared") {
            const p = this._pending.get(msg.id);
            if (!p)
                return;
            this._pending.delete(msg.id);
            p.cleanup();
            if (msg.type === "result") {
                p.resolve(msg.dataset);
                return;
            }
            if (msg.type === "cleared") {
                p.resolve(undefined);
                return;
            }
            const err = new Error(msg.message || "PointCloudWorker error");
            err.name = msg.name || "PointCloudWorkerError";
            if (msg.stack)
                err.workerStack = msg.stack;
            p.reject(err);
        }
    }
    // ------------------------------------------------------------ public API
    /** Build in the worker from chunked/whole input. Resolves to the dataset. */
    async build(input, opts = {}, control = {}) {
        if (this._disposed)
            throw new Error("PointCloudWorkerClient is disposed");
        const { onProgress, signal } = control || {};
        if (signal && signal.aborted)
            throw abortError();
        if (!this._usableWorker())
            return this._buildOnMain(input, opts, onProgress, signal);
        const plan = planPointCloudWorkerInput(input, opts);
        const id = ++this._seq;
        const p = this._track(id, "build", onProgress, signal);
        if (p.settled) {
            p.promise.catch(() => { });
            throw abortError();
        } // signal aborted synchronously
        p.emit({ phase: "prepare", fraction: 0 });
        if (p.settled) {
            p.promise.catch(() => { });
            throw abortError();
        }
        try {
            if (plan.kind === "chunked")
                await this._sendChunkedBuild(p, plan);
            else
                this._post({ type: "build-whole", id, input, opts: plan.opts });
        }
        catch (err) {
            this._pending.delete(id);
            p.cleanup();
            if (!p.settled)
                p.reject(err);
            p.promise.catch(() => { });
            // Uncloneable opts/input: build synchronously on the main thread instead.
            if (err && err.name === "DataCloneError")
                return this._buildOnMain(input, opts, onProgress, signal);
            throw err;
        }
        return p.promise;
    }
    async _sendChunkedBuild(p, plan) {
        const id = p.id;
        const share = this.uploadShare;
        const n = plan.n;
        const posLen = plan.positions.length;
        const posChunkBytes = Math.max(4, Math.floor(this.chunkBytes / 4) * 4);
        const posChunkElems = posChunkBytes / 4;
        const posChunks = Math.ceil(posLen / posChunkElems);
        let colChunks = 0;
        let colChunkElems = 0;
        if (plan.colors) {
            colChunkElems = plan.colors.kind === "u32"
                ? Math.max(1, Math.floor(this.chunkBytes / 4))
                : Math.max(1, Math.floor(this.chunkBytes));
            colChunks = Math.ceil(plan.colors.source.length / colChunkElems);
        }
        const chunksTotal = posChunks + colChunks;
        const totalBytes = Math.max(1, plan.totalBytes);
        let sentBytes = 0;
        let chunkIndex = 0;
        this._post({
            type: "build-begin", id, n,
            positions: { totalElements: posLen },
            colors: plan.colors ? { kind: plan.colors.kind, totalElements: plan.colors.totalElements } : null,
            opts: plan.chunkOpts,
            uploadShare: share,
        });
        const emitUpload = (done) => {
            p.emit({
                phase: "upload",
                fraction: share * (done ? 1 : sentBytes / totalBytes),
                loadedBytes: sentBytes,
                totalBytes: plan.totalBytes,
                chunkIndex,
                chunksTotal,
                ...(done ? { done: true } : {}),
            });
        };
        const checkAbort = () => { if (p.settled || (p.signal && p.signal.aborted))
            throw abortError(); };
        for (let start = 0; start < posLen; start += posChunkElems) {
            checkAbort();
            const chunk = plan.positions.slice(start, Math.min(posLen, start + posChunkElems));
            this._post({ type: "chunk", id, stream: "positions", data: chunk.buffer }, [chunk.buffer]);
            sentBytes += chunk.byteLength;
            chunkIndex++;
            emitUpload(false);
            await yieldToMain();
        }
        if (plan.colors) {
            const src = plan.colors.source;
            for (let start = 0; start < src.length; start += colChunkElems) {
                checkAbort();
                const chunk = src.slice(start, Math.min(src.length, start + colChunkElems));
                this._post({ type: "chunk", id, stream: "colors", data: chunk.buffer }, [chunk.buffer]);
                sentBytes += chunk.byteLength;
                chunkIndex++;
                emitUpload(false);
                await yieldToMain();
            }
        }
        checkAbort();
        emitUpload(true);
        this._post({ type: "build-commit", id });
    }
    /** Filter the worker-retained base dataset; same semantics as filterPointCloud(base, categories). */
    async filter(params = {}, control = {}) {
        if (this._disposed)
            throw new Error("PointCloudWorkerClient is disposed");
        const { onProgress, signal } = control || {};
        if (signal && signal.aborted)
            throw abortError();
        const raw = Array.isArray(params) ? params : (params && typeof params === "object" ? params.categories : params);
        let categories = null;
        if (raw != null) {
            if (typeof raw === "number")
                categories = [raw];
            else if (typeof raw === "string" && raw === "all")
                categories = null;
            else
                categories = Array.from(raw);
        }
        if (!this._usableWorker())
            return this._filterOnMain(categories, onProgress, signal);
        const id = ++this._seq;
        const p = this._track(id, "filter", onProgress, signal);
        if (p.settled) {
            p.promise.catch(() => { });
            throw abortError();
        }
        p.emit({ phase: "prepare", fraction: 0 });
        if (p.settled) {
            p.promise.catch(() => { });
            throw abortError();
        }
        try {
            this._post({ type: "filter", id, categories, opts: {} });
        }
        catch (err) {
            this._pending.delete(id);
            p.cleanup();
            if (!p.settled)
                p.reject(err);
            p.promise.catch(() => { });
            throw err;
        }
        return p.promise;
    }
    /** Tell the worker to drop its retained base dataset (and any in-flight chunk build). */
    async clear() {
        this._fallbackBase = null;
        if (this._disposed || !this._usableWorker())
            return;
        const id = ++this._seq;
        const p = this._track(id, "clear", null, null);
        try {
            this._post({ type: "clear", id });
        }
        catch (err) {
            this._pending.delete(id);
            p.cleanup();
            if (!p.settled)
                p.reject(err);
            p.promise.catch(() => { });
            throw err;
        }
        await p.promise;
    }
    /** Terminate the worker and release all references; idempotent. */
    dispose() {
        if (this._disposed)
            return;
        this._disposed = true;
        for (const p of [...this._pending.values()]) {
            p.cleanup();
            p.promise.catch(() => { });
            p.reject(new Error("PointCloudWorkerClient disposed"));
        }
        this._pending.clear();
        try {
            this.worker?.terminate?.();
        }
        catch { /* ignore */ }
        this.worker = null;
        this._fallbackBase = null;
    }
    terminate() { this.dispose(); }
    // --------------------------------------------- main-thread fallback paths
    async _buildOnMain(input, opts, onProgress, signal) {
        if (signal && signal.aborted)
            throw abortError();
        let last = -1;
        const emit = (p) => {
            let f = Number(p && p.fraction);
            if (!Number.isFinite(f))
                f = 0;
            f = clamp01(f);
            if (f < last)
                f = last;
            last = f;
            if (typeof onProgress === "function") {
                try {
                    onProgress({ ...p, kind: "build", fraction: f });
                }
                catch { /* ignore */ }
            }
        };
        emit({ phase: "prepare", fraction: 0 });
        const ds = buildPointCloud(input, { ...opts, onProgress: emit });
        this._fallbackBase = ds;
        return ds;
    }
    async _filterOnMain(categories, onProgress, signal) {
        if (signal && signal.aborted)
            throw abortError();
        if (!this._fallbackBase)
            throw new Error("PointCloudWorkerClient: no base dataset (worker unavailable and no main-thread build)");
        let last = -1;
        const emit = (p) => {
            let f = clamp01(Number(p && p.fraction) || 0);
            if (f < last)
                f = last;
            last = f;
            if (typeof onProgress === "function") {
                try {
                    onProgress({ ...p, kind: "filter", fraction: f });
                }
                catch { /* ignore */ }
            }
        };
        emit({ phase: "prepare", fraction: 0 });
        return filterPointCloud(this._fallbackBase, categories, { onProgress: emit });
    }
}

// Doodle — pure helpers for the committed shape layer (no WebGL / DOM).
//
// Shape data is the v1 shape format used by doodle/mouse-handler.js:
//   { id, type, pos, color }
//   rect:        pos = [x, y, w, h]            (world image pixels, axis aligned)
//   circle:      pos = [cx, cy, r]
//   ellipse:     pos = [cx, cy, rx, ry]
//   line:        pos = [x0, y0, x1, y1]
//   arrow_line:  pos = [x0, y0, x1, y1]
//   point:       pos = [cx, cy]
//   polygon / closed_path / path: pos = [x0, y0, x1, y1, ...] (flat)
//
// `id` may be a number or a string.  Camera objects are the ones returned by
// cameraFromOsd (doodle/camera.js): css = M * world + t.  In 2.0 this is a
// general 2x2 affine matrix (shear / non-uniform scale / flip / rotation all
// supported); the renderer handles the full matrix.
//
// Primitive GPU layout (24 bytes / instance):
//   pos  Float32Array ×4   v1 pos (rect gets normalised x,y,w,h)
//   aux  Uint8Array  ×8    [kind, hidden, 0, 0, r, g, b, a]  (RGBA normalized)
// Path GPU layout (30 bytes / instance):
//   pos  Float32Array ×4   edge: a.xy,b.zw | join: prev.xy,cur.zw | disk: c.xy
//   next Float32Array ×2   join: next.xy
//   info Uint8Array  ×2    [kind, hidden]
//   color Uint8Array ×4    r,g,b,a
//
// Path instance kinds: 0 = butt-end edge rectangle, 1 = round capsule edge,
// 2 = disk (round join / round cap), 3 = miter-or-bevel join polygon.
//
// Stroke style (v1-aligned defaults): join 'miter', cap 'butt', miterLimit 10.
//   * polygon / closed_path: all vertices are joins (incl. the closing vertex).
//   * path: interior vertices are joins; open ends use cap (butt | round).
//   * line / arrow_line: cap applies to the shaft/wing ends; join applies to
//     the arrow-head tip (v1 draws the head as a 3-point polyline).
/** Shader kind ids (circle is rendered by the ellipse SDF with rx == ry). */
const KIND = Object.freeze({
    rect: 0,
    ellipse: 1, // circle + ellipse
    line: 2,
    arrow_line: 3,
    point: 4,
});
const PRIM_POS_FLOATS = 4;
const PRIM_AUX_BYTES = 8; // [kind, hidden, 0, 0, r, g, b, a]
const PRIM_INSTANCE_BYTES = PRIM_POS_FLOATS * 4 + PRIM_AUX_BYTES; // 24
const PATH_INSTANCE_BYTES = 16 + 8 + 2 + 4; // 30
/** Path shader kinds. */
const PATH_KIND = Object.freeze({
    edge: 0, // butt-end rectangle
    capsule: 1, // round-ended edge (round join + round cap optimisation)
    disk: 2, // round join / round cap
    join: 3, // miter (or bevel) join polygon, VS decides using miterLimit
});
/** Arrow head geometry matching v1's generateArrowPath: axial 8.66 CSS px, half 5 CSS px. */
const ARROW_HEAD_AXIAL = 8.66;
const ARROW_HEAD_HALF = 5.0;
const ARROW_HEAD_REACH = Math.hypot(ARROW_HEAD_AXIAL, ARROW_HEAD_HALF); // 10.0
/**
 * Extra CSS px added around stroke quads beyond halfStroke for the AA ramp.
 * The analytic ramp only reaches hs + 0.5 CSS px at DPR1 (0.25 at DPR2), so a
 * 0.75 pad leaves a safe margin while keeping the instanced quads tight.
 */
const AA_PAD = 0.75;
const DEFAULT_COLOR = "#FF0000";
const DEFAULT_STROKE_STYLE = Object.freeze({ join: "miter", cap: "butt", miterLimit: 10 });
const STROKE_JOINS = Object.freeze(["miter", "bevel", "round"]);
const STROKE_CAPS = Object.freeze(["butt", "round"]);
function keyOf(id) {
    // String() tolerates numeric ids / numeric strings coming from different 2.0
    // call sites (v1 used uuid strings, 2.0 uses numbers).  Pathological datasets
    // that contain both id 1 and id "1" at once are not supported.
    return String(id);
}
function isPrimitiveType(type) {
    return type === "rect" || type === "circle" || type === "ellipse" || type === "line" || type === "arrow_line" || type === "point";
}
function isPathType(type) {
    return type === "polygon" || type === "closed_path" || type === "path";
}
function isPathClosed(type) {
    return type === "polygon" || type === "closed_path";
}
function finite(v) {
    return typeof v === "number" && Number.isFinite(v);
}
/**
 * Normalise a partial stroke style against a base.  Invalid join/cap values
 * are ignored (base value kept).  miterLimit is clamped to >= 1 (same as the
 * Canvas2D overlay); NaN / non-numeric values are ignored.
 */
function normalizeStrokeStyle(input, base = DEFAULT_STROKE_STYLE) {
    const out = { join: base.join, cap: base.cap, miterLimit: base.miterLimit };
    if (input && typeof input === "object") {
        if (typeof input.join === "string" && STROKE_JOINS.includes(input.join))
            out.join = input.join;
        if (typeof input.cap === "string" && STROKE_CAPS.includes(input.cap))
            out.cap = input.cap;
        if (input.miterLimit !== undefined) {
            const v = Number(input.miterLimit);
            if (Number.isFinite(v))
                out.miterLimit = Math.max(1, v);
        }
    }
    return out;
}
/**
 * Build the GPU instance payload for a primitive shape.
 * Returns null when the shape is not a valid primitive (bad type/pos).
 * `hidden` is written into aux[1] (the vertex shader collapses hidden quads).
 */
function shapeToPrimitive(shape, { hidden = false, defaultColor = DEFAULT_COLOR } = {}) {
    if (!shape || !isPrimitiveType(shape.type))
        return null;
    const pos = shape.pos;
    if (!pos || typeof pos.length !== "number")
        return null;
    const type = shape.type;
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    let kind = KIND.point;
    if (type === "rect") {
        if (pos.length < 4)
            return null;
        a = +pos[0];
        b = +pos[1];
        c = +pos[2];
        d = +pos[3];
        if (!finite(a) || !finite(b) || !finite(c) || !finite(d))
            return null;
        // Normalise drag-backwards rects; v1's mouse-handler normally already did.
        if (c < 0) {
            a += c;
            c = -c;
        }
        if (d < 0) {
            b += d;
            d = -d;
        }
        kind = KIND.rect;
    }
    else if (type === "circle") {
        if (pos.length < 3)
            return null;
        a = +pos[0];
        b = +pos[1];
        c = Math.abs(+pos[2]);
        d = c;
        if (!finite(a) || !finite(b) || !finite(c))
            return null;
        kind = KIND.ellipse;
    }
    else if (type === "ellipse") {
        if (pos.length < 4)
            return null;
        a = +pos[0];
        b = +pos[1];
        c = Math.abs(+pos[2]);
        d = Math.abs(+pos[3]);
        if (!finite(a) || !finite(b) || !finite(c) || !finite(d))
            return null;
        kind = KIND.ellipse;
    }
    else if (type === "line" || type === "arrow_line") {
        if (pos.length < 4)
            return null;
        a = +pos[0];
        b = +pos[1];
        c = +pos[2];
        d = +pos[3];
        if (!finite(a) || !finite(b) || !finite(c) || !finite(d))
            return null;
        kind = type === "line" ? KIND.line : KIND.arrow_line;
    }
    else if (type === "point") {
        if (pos.length < 2)
            return null;
        a = +pos[0];
        b = +pos[1];
        c = 0;
        d = 0;
        if (!finite(a) || !finite(b))
            return null;
        kind = KIND.point;
    }
    else {
        return null;
    }
    const color = colorToRgba(shape.color === undefined || shape.color === null ? defaultColor : shape.color, colorToRgba(defaultColor));
    return {
        kind,
        pos: [a, b, c, d],
        color: [color[0], color[1], color[2], color[3]],
    };
}
/**
 * Extract flat path geometry from a polygon / closed_path / path shape.
 * Copies points so later mutation of shape.pos cannot desync GPU state (call
 * updateShape to apply edits).  Returns null when pos is missing/invalid.
 * n < 2 is allowed: the shape is tracked but contributes no edges.
 */
function extractPath(shape) {
    if (!shape || !isPathType(shape.type))
        return null;
    const pos = shape.pos;
    if (!pos || typeof pos.length !== "number")
        return null;
    const n = Math.floor(pos.length / 2);
    const closed = isPathClosed(shape.type);
    if (n < 2) {
        return { pts: new Float32Array(0), n: Math.max(0, n), closed, edgeCount: 0, bbox: null };
    }
    const pts = new Float32Array(n * 2);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
        const x = +pos[i * 2];
        const y = +pos[i * 2 + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y))
            return null;
        pts[i * 2] = x;
        pts[i * 2 + 1] = y;
        if (x < minX)
            minX = x;
        if (x > maxX)
            maxX = x;
        if (y < minY)
            minY = y;
        if (y > maxY)
            maxY = y;
    }
    return { pts, n, closed, edgeCount: closed ? n : n - 1, bbox: [minX, minY, maxX, maxY] };
}
/**
 * Upper bound on GPU path instances emitted for one shape under a stroke style
 * (straight joins are skipped during build, so the actual count can be lower).
 */
function pathInstanceCount(n, closed, style = DEFAULT_STROKE_STYLE) {
    if (n < 2)
        return 0;
    if (style.join === "round" && style.cap === "round")
        return closed ? n : n - 1;
    let c = closed ? n : n - 1; // edge rectangles
    c += closed ? n : Math.max(0, n - 2); // miter / bevel / round joins at vertices
    if (!closed && style.cap === "round")
        c += 2; // round end caps (disks)
    return c;
}
/**
 * Write one path's GPU instances into the flat arrays.
 * `out` = { pos: Float32Array, next: Float32Array, info: Uint8Array, color: Uint8Array }
 * `offset` is the starting instance index.  Returns the number of instances written.
 */
function writePathShape(pts, n, closed, rgba, style, hidden, out, offset) {
    if (n < 2)
        return 0;
    const join = style.join;
    const cap = style.cap;
    const r = rgba[0];
    const g = rgba[1];
    const b = rgba[2];
    const a = rgba[3];
    const hid = hidden ? 1 : 0;
    const { pos, next, info, color } = out;
    let o = offset;
    const emit = (kind, x0, y0, x1, y1, x2, y2) => {
        const p = o * 4;
        pos[p] = x0;
        pos[p + 1] = y0;
        pos[p + 2] = x1;
        pos[p + 3] = y1;
        const q = o * 2;
        next[q] = x2;
        next[q + 1] = y2;
        info[q] = kind;
        info[q + 1] = hid;
        const c = o * 4;
        color[c] = r;
        color[c + 1] = g;
        color[c + 2] = b;
        color[c + 3] = a;
        o++;
    };
    // Round join + round cap: union of per-edge capsules is exact (fast path).
    if (join === "round" && cap === "round") {
        const edges = closed ? n : n - 1;
        for (let i = 0; i < edges; i++) {
            const j = i + 1 === n ? 0 : i + 1;
            emit(PATH_KIND.capsule, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], 0, 0);
        }
        return o - offset;
    }
    // 1) butt-end edge rectangles
    const edges = closed ? n : n - 1;
    for (let i = 0; i < edges; i++) {
        const j = i + 1 === n ? 0 : i + 1;
        emit(PATH_KIND.edge, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], 0, 0);
    }
    // 2) joins at vertices (all vertices for closed; interior only for open)
    const joinStart = closed ? 0 : 1;
    const joinEnd = closed ? n : n - 1; // exclusive
    for (let i = joinStart; i < joinEnd; i++) {
        const ip = i === 0 ? n - 1 : i - 1;
        const inx = i + 1 === n ? 0 : i + 1;
        const px = pts[ip * 2];
        const py = pts[ip * 2 + 1];
        const cx = pts[i * 2];
        const cy = pts[i * 2 + 1];
        const nx = pts[inx * 2];
        const ny = pts[inx * 2 + 1];
        const d1x = cx - px;
        const d1y = cy - py;
        const d2x = nx - cx;
        const d2y = ny - cy;
        const l1 = Math.hypot(d1x, d1y);
        const l2 = Math.hypot(d2x, d2y);
        if (l1 < 1e-6 || l2 < 1e-6)
            continue;
        const cross = d1x * d2y - d1y * d2x;
        const dot = d1x * d2x + d1y * d2y;
        // Nearly straight (turn < ~1.7°): butt ends meet within ~hs*tan(turn/2) <
        // 0.03 CSS px; skip the sliver so dense smooth paths do not pay for joins.
        if (Math.abs(cross) <= 0.03 * l1 * l2 && dot > 0)
            continue;
        if (join === "round") {
            emit(PATH_KIND.disk, cx, cy, 0, 0, 0, 0);
        }
        else {
            emit(PATH_KIND.join, px, py, cx, cy, nx, ny);
        }
    }
    // 3) round caps on open ends (disks); butt caps need nothing
    if (!closed && cap === "round") {
        emit(PATH_KIND.disk, pts[0], pts[1], 0, 0, 0, 0);
        emit(PATH_KIND.disk, pts[(n - 1) * 2], pts[(n - 1) * 2 + 1], 0, 0, 0, 0);
    }
    return o - offset;
}
/**
 * Replace sharp vertices of a polyline with small circular fillets (world
 * units).  Returns a new point array; straight / hairpin vertices are kept.
 * `closed` rounds every vertex including the wrap-around vertex.
 */
function roundPathCorners(pts, n, closed, radius) {
    if (!(radius > 1e-6) || n < 3)
        return { pts, n };
    const out = [];
    const corners = new Array(n);
    const at = (i) => (((i % n) + n) % n) * 2;
    for (let i = 0; i < n; i++) {
        if (!closed && (i === 0 || i === n - 1))
            continue;
        const bi = at(i);
        const ai = at(i - 1);
        const ci = at(i + 1);
        const bx = +pts[bi];
        const by = +pts[bi + 1];
        const ax = +pts[ai];
        const ay = +pts[ai + 1];
        const cx = +pts[ci];
        const cy = +pts[ci + 1];
        let ux = ax - bx;
        let uy = ay - by;
        let vx = cx - bx;
        let vy = cy - by;
        const lu = Math.hypot(ux, uy);
        const lv = Math.hypot(vx, vy);
        if (lu < 1e-6 || lv < 1e-6)
            continue;
        ux /= lu;
        uy /= lu;
        vx /= lv;
        vy /= lv;
        const dot = Math.max(-1, Math.min(1, ux * vx + uy * vy));
        const phi = Math.acos(dot); // interior angle between the two legs
        if (phi < 0.1 || phi > Math.PI - 0.05)
            continue;
        const half = (Math.PI - phi) / 2;
        const tanHalf = Math.tan(half);
        let d = radius * tanHalf; // tangent distance from the vertex
        const maxD = Math.min(lu, lv) * 0.45;
        if (d > maxD)
            d = maxD;
        if (d < 1e-6)
            continue;
        const rr = d / tanHalf;
        let bxn = ux + vx;
        let byn = uy + vy;
        const bl = Math.hypot(bxn, byn);
        if (bl < 1e-6)
            continue;
        bxn /= bl;
        byn /= bl;
        const dist = rr / Math.max(Math.sin(phi / 2), 1e-6);
        const ox = bx + bxn * dist;
        const oy = by + byn * dist;
        const t1x = bx + ux * d;
        const t1y = by + uy * d;
        const t2x = bx + vx * d;
        const t2y = by + vy * d;
        const a1 = Math.atan2(t1y - oy, t1x - ox);
        const a2 = Math.atan2(t2y - oy, t2x - ox);
        let delta = a2 - a1;
        while (delta > Math.PI)
            delta -= Math.PI * 2;
        while (delta < -Math.PI)
            delta += Math.PI * 2;
        const seg = Math.max(2, Math.min(12, Math.ceil(Math.abs(delta) / (Math.PI / 12))));
        const cp = [];
        for (let k = 0; k <= seg; k++) {
            const a = a1 + (delta * k) / seg;
            cp.push(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr);
        }
        corners[i] = cp;
    }
    const emit = (i) => {
        const c = corners[i];
        if (!c) {
            out.push(+pts[at(i)], +pts[at(i) + 1]);
            return;
        }
        for (let k = 0; k < c.length; k++)
            out.push(c[k]);
    };
    if (closed) {
        for (let i = 0; i < n; i++)
            emit(i);
    }
    else {
        out.push(+pts[0], +pts[1]);
        for (let i = 1; i < n - 1; i++)
            emit(i);
        out.push(+pts[(n - 1) * 2], +pts[(n - 1) * 2 + 1]);
    }
    return { pts: new Float32Array(out), n: out.length / 2 };
}
// ---------------------------------------------------------------------------
// Camera helpers (world image px -> CSS px; general 2x2 affine + translation)
// ---------------------------------------------------------------------------
function num$1(v, d) {
    return Number.isFinite(+v) ? +v : d;
}
/**
 * Normalise an affine camera ({m00,m01,m10,m11,tx,ty}, as from cameraFromOsd).
 * css.x = m00*x + m01*y + tx ; css.y = m10*x + m11*y + ty.
 *
 * The rendered SDFs handle a general 2x2 linear part: shear, non-uniform
 * scale, rotation and mirror (flip) are all supported.
 * `i00..i11` are the rows of the inverse 2x2 (screen delta -> world delta);
 * `det` is the determinant; `singular` marks a non-invertible camera.
 */
function readCamera(cam) {
    const c = cam || {};
    const m00 = num$1(c.m00, 1);
    const m01 = num$1(c.m01, 0);
    const m10 = num$1(c.m10, 0);
    const m11 = num$1(c.m11, 1);
    const tx = num$1(c.tx, 0);
    const ty = num$1(c.ty, 0);
    const det = m00 * m11 - m01 * m10;
    const singular = Math.abs(det) < 1e-12;
    let i00 = 1;
    let i01 = 0;
    let i10 = 0;
    let i11 = 1;
    if (!singular) {
        i00 = m11 / det;
        i01 = -m01 / det;
        i10 = -m10 / det;
        i11 = m00 / det;
    }
    const sx = Math.hypot(m00, m10) || 1e-9;
    const sy = Math.hypot(m01, m11) || 1e-9;
    return { m00, m01, m10, m11, tx, ty, det, singular, i00, i01, i10, i11, sx, sy };
}
function worldToCss(cam, x, y) {
    return { x: cam.m00 * x + cam.m01 * y + cam.tx, y: cam.m10 * x + cam.m11 * y + cam.ty };
}
function cssToWorld(cam, x, y) {
    const det = cam.m00 * cam.m11 - cam.m01 * cam.m10;
    if (!det)
        return { x: 0, y: 0 };
    const dx = x - cam.tx;
    const dy = y - cam.ty;
    return {
        x: (cam.m11 * dx - cam.m01 * dy) / det,
        y: (cam.m00 * dy - cam.m10 * dx) / det,
    };
}
/**
 * World-space AABB of the viewport (conservative for sheared/rotated cameras:
 * the view is a parallelogram; we take the AABB of its four corners), expanded
 * by marginCss (converted per-axis with the inverse matrix's column norms so a
 * screen-space margin maps to a conservative world margin in every direction).
 * Returns [minX,minY,maxX,maxY] or null when the camera is singular.
 */
function worldViewBounds(cam, cssW, cssH, marginCss = 0) {
    const det = cam.m00 * cam.m11 - cam.m01 * cam.m10;
    if (!det || Math.abs(det) < 1e-12)
        return null;
    const corners = [
        [0, 0],
        [cssW, 0],
        [0, cssH],
        [cssW, cssH],
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of corners) {
        const w = cssToWorld(cam, x, y);
        if (w.x < minX)
            minX = w.x;
        if (w.x > maxX)
            maxX = w.x;
        if (w.y < minY)
            minY = w.y;
        if (w.y > maxY)
            maxY = w.y;
    }
    if (marginCss > 0) {
        // Conservative world margin: a CSS margin of m corresponds to a world
        // displacement whose screen length is <= max singular value; use the
        // inverse rows' Euclidean norms (<= 1/sigma_min) as the per-axis bound.
        const ix = Math.hypot(cam.i00 || 0, cam.i01 || 0) || 0;
        const iy = Math.hypot(cam.i10 || 0, cam.i11 || 0) || 0;
        minX -= marginCss * ix;
        maxX += marginCss * ix;
        minY -= marginCss * iy;
        maxY += marginCss * iy;
    }
    return [minX, minY, maxX, maxY];
}
/** Does the world AABB `bbox` intersect `bounds` (both [minX,minY,maxX,maxY])? */
function boundsIntersect(bbox, bounds) {
    return !(bbox[2] < bounds[0] || bbox[0] > bounds[2] || bbox[3] < bounds[1] || bbox[1] > bounds[3]);
}

// Doodle — committed annotation shape layer (WebGL2).
//
// Scope: the *committed* shapes that Doodle draws as static annotations.  The
// editing layer (tempShape / hoverShape / anchors) is drawn by
// doodle/overlay.js (Canvas2D) and is NOT handled here.
//
// Supported committed shape types (v1 shape format: {id, type, pos, color}):
//   rect, circle, ellipse, line, arrow_line, point,
//   polygon, closed_path, path
//
// Stroke style (v1-aligned defaults; setStrokeStyle / getStrokeStyle):
//   join: 'miter' | 'bevel' | 'round'      default 'miter'
//   cap:  'butt'  | 'round'                default 'butt'
//   miterLimit: number (>= 1)              default 10
//   * polygon / closed_path: every vertex (incl. the closing vertex) is a join;
//     polygon/closed_path have no caps.
//   * path: interior vertices are joins; open ends use cap.
//   * line: cap at both ends (join ignored).
//   * arrow_line: shaft + 3-point arrow-head polyline [wing1, tip, wing2];
//     join applies at the tip, cap applies to the wing ends and shaft start.
//     Head geometry matches v1 generateArrowPath: axial 8.66 CSS px, half 5.
//   * miter joins that exceed miterLimit fall back to bevel (per vertex, in the
//     vertex shader, so shear/non-uniform cameras are handled exactly).
//   * round joins are drawn as capsule/disk unions (same as before).
//   * alpha < 1 strokes overlap at joins (alpha blending double-blends); v1
//     committed colors are opaque, so this is only a caveat for translucent
//     user colors.
//
// Rendering model
// ---------------
//  * rect:       inverse affine -> world offset; per-axis screen gradient gives
//                the CSS distance to the affine-mapped edges, max() -> sharp
//                miter corners.  Stroke band |d| <= halfStroke.  Any affine.
//  * circle / ellipse: inverse-affine to world normalised radial g, with a
//                screen-gradient distance d = g / |grad_screen g| -> 2 CSS px
//                stroke under arbitrary affine (shear/non-uniform/flip/rotate).
//  * line:       butt -> oriented box SDF; round -> capsule SDF.
//  * arrow_line: union SDF of shaft, two wing boxes/capsules, and the tip join
//                (miter quad / bevel triangle / round disk).
//  * point:      filled screen-space disc (radius pointRadius CSS).
//  * polygon/closed_path/path: instanced screen-space stroke geometry.
//      - butt-end edge rectangles (or capsules when join+cap are both round)
//      - miter/bevel join polygons (convex plane SDF) or round join disks
//      - round end caps as disks for open paths
//    All path instances are uploaded once and drawn in ONE instanced call.
//    Hidden + offscreen instances are collapsed in the vertex shader; hidden
//    path shapes are a range bufferSubData of the 2-byte info attribute.
//  * primitives: ONE instanced draw call; hidden + screen-AABB-offscreen
//    instances are collapsed in the vertex shader (exact per-instance AABB;
//    arrow quads are tight oriented quads around shaft+head).  Stats only:
//    a CPU pass counts instances whose conservative world bounding circle may
//    intersect the viewport (O(1) fast path when all anchors are inside an
//    axis-aligned view) -> visiblePrimitiveInstances / culledPrimitiveInstances
//    and lets the layer skip a fully-culled draw.  The GPU may draw slightly
//    fewer than `visiblePrimitiveInstances` (never more).
//  * camera: GENERAL affine world(image px) -> CSS:
//      css = (m00*x + m01*y + tx, m10*x + m11*y + ty)
//    rotation, mirror, non-uniform scale and shear are all supported.
//  * DPR: canvas backing = round(css * dpr); shaders evaluate SDFs in CSS px
//    and use aa = 1 / (device px per CSS px) -> 1 device px analytic AA ramp.
//    A 2 CSS px stroke is 2 device px at DPR1 and 4 device px at DPR2.
//  * instance layouts: primitives 24 B/instance (16 B pos + 8 B aux:
//    [kind, hidden, 0, 0, rgba]); paths 30 B/instance (16 B pos + 8 B next +
//    2 B info + 4 B color).
//  * updates: primitive add/update/remove are O(1) bufferSubData edits;
//    addShapes batches into one range per buffer.  Path add/update/remove and
//    join/cap changes rebuild the path buffers once; hidden/miterLimit do not
//    rebuild.  Camera changes never upload.
//  * WebGL context loss: preventDefault + re-init + re-upload from CPU mirrors.
//
// Public API
// ----------
//   new ShapeRenderer(canvas, { strokeWidth = 2, pointRadius = 6,
//                               join = 'miter', cap = 'butt', miterLimit = 10,
//                               strokeStyle?: {join,cap,miterLimit},
//                               defaultColor = '#FF0000' })
//   resize(cssW, cssH, dpr)
//   setCamera(cam)                  cameraFromOsd object (m00,m01,m10,m11,tx,ty)
//   setStrokeStyle({join,cap,miterLimit})  -> normalized style
//   getStrokeStyle()                -> {join,cap,miterLimit}  (+ strokeStyle getter)
//   addShape(shape) / addShapes(shapes)
//   updateShape(shape)
//   removeShape(shapeOrId) / removeShapes(shapesOrIds)
//   clear()
//   setHidden(id, hidden)
//   setStrokeWidth(px) / setPointRadius(px)
//   render()                        draws a frame, returns getStats()
//   getStats()
//   destroy()
//
// IDs may be numbers or strings (internally String(id)).
// Stats (LAST-FRAME unless noted): shapeCount / primitiveShapes / pathShapes /
// hiddenCount / hiddenPrimitiveCount / primitiveInstances (non-hidden) /
// primitiveInstancesTotal / visiblePrimitiveInstances (conservative bounding-
// circle estimate) / culledPrimitiveInstances (non-hidden minus visible) /
// pathInstancesTotal (edges+joins+caps) / pathEdgeInstancesTotal /
// pathJoinInstancesTotal / pathInstances (= visible, shape-level AABB estimate)
// / pathVertices / pathShapesDrawn / visiblePathInstances / visiblePathShapes /
// culledPathInstances / hiddenPathInstances / drawCalls / lastRenderMs.
// GPU culling is exact per instance; path visible stats are conservative
// shape-level AABB sums (a partially visible shape contributes all its
// instances).  bufferUploads / bytesUploaded / pathRebuilds are cumulative.
// ---------------------------------------------------------------------------
// GLSL — primitive layer (rect / circle / ellipse / line / arrow_line / point)
// ---------------------------------------------------------------------------
const PRIM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aP0;   // v1 pos (x,y,w,h | cx,cy,r,_ | cx,cy,rx,ry | ax,ay,bx,by | cx,cy,_,_)
layout(location = 1) in vec2 aInfo; // kind, hidden (u8 -> float)
layout(location = 2) in vec4 aColor;

uniform vec2 uM0;       // row 0 of camera: css.x = dot(uM0, world) + uT.x
uniform vec2 uM1;       // row 1 of camera: css.y = dot(uM1, world) + uT.y
uniform vec2 uT;
uniform vec2 uViewport; // CSS px
uniform float uHalfStroke;  // CSS px
uniform float uPointRadius; // CSS px
uniform float uMiterLimit;
uniform float uJoinMode;    // 0 miter, 1 bevel, 2 round
uniform float uCapRound;    // 0 butt, 1 round

out vec2 vCss;
flat out vec4 vA;
flat out vec4 vB;
flat out vec4 vColor;
flat out float vKind;

const float HEAD_AXIAL = ${ARROW_HEAD_AXIAL.toFixed(2)};
const float HEAD_HALF = ${ARROW_HEAD_HALF.toFixed(2)};
const float HEAD_REACH = ${ARROW_HEAD_REACH.toFixed(2)};
const float AA_PAD = ${AA_PAD.toFixed(2)};

vec2 toCss(vec2 w) { return vec2(dot(uM0, w), dot(uM1, w)) + uT; }

void main() {
  float kind = aInfo.x;
  if (aInfo.y > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = kind;
    return;
  }
  float hs = uHalfStroke;
  float pad = hs + AA_PAD;
  vec2 c01 = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 p;
  vec4 va = vec4(0.0);
  vec4 vb = vec4(0.0);
  float outKind = kind;

  if (kind < 0.5) {
    // rect: exact affine image = convex quad from the 4 world corners.
    vec2 cw = aP0.xy + aP0.zw * 0.5;
    vec2 hw = abs(aP0.zw) * 0.5;
    vec2 c = toCss(cw);
    // exact screen AABB of the transformed rectangle
    vec2 ex = vec2(abs(uM0.x) * hw.x + abs(uM0.y) * hw.y,
                   abs(uM1.x) * hw.x + abs(uM1.y) * hw.y);
    vec2 lo = c - ex - pad;
    vec2 hi = c + ex + pad;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = mix(lo, hi, c01);
    // screen centre + WORLD half extents; the fragment shader transforms the
    // pixel back to world space (inverse affine) and normalises each axis by
    // its screen gradient -> exact quad stroke band, O(1) math, any affine.
    va = vec4(c, hw.x, hw.y);
    outKind = 0.0;
  } else if (kind < 1.5) {
    // circle / ellipse: affine image is an ellipse; AABB via the support function.
    vec2 c = toCss(aP0.xy);
    float rx = aP0.z;
    float ry = aP0.w;
    vec2 ex = vec2(sqrt((uM0.x * rx) * (uM0.x * rx) + (uM0.y * ry) * (uM0.y * ry)),
                   sqrt((uM1.x * rx) * (uM1.x * rx) + (uM1.y * ry) * (uM1.y * ry)));
    vec2 lo = c - ex - pad;
    vec2 hi = c + ex + pad;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = mix(lo, hi, c01);
    va = vec4(c, rx, ry); // screen center + WORLD radii (inverse affine in FS)
    outKind = 1.0;
  } else if (kind < 2.5) {
    // line: screen-space endpoints; butt box or round capsule
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    vec2 lo = min(a, b) - pad;
    vec2 hi = max(a, b) + pad;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    vec2 d = b - a;
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float alongPad = (uCapRound > 0.5 ? hs : 0.0) + AA_PAD;
    float along = mix(-alongPad, len + alongPad, c01.x);
    float across = mix(-(hs + pad), hs + pad, c01.y);
    p = a + dir * along + nrm * across;
    va = vec4(a, b);
    vb = vec4(dir, len, 0.0);
    outKind = 2.0;
  } else if (kind < 3.5) {
    // arrow_line: shaft + (wing1 -> tip -> wing2) head; constant CSS geometry.
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    float miterReach = (uJoinMode < 0.5) ? uMiterLimit * hs : 0.0;
    float reach = max(HEAD_REACH + hs, miterReach) + AA_PAD;
    vec2 lo = min(a, b) - reach;
    vec2 hi = max(a, b) + reach;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    // Tight ORIENTED quad around the shaft + head (instead of the huge AABB):
    // along: a's start cap .. b + miter/round tip; across: wing half + stroke.
    vec2 ab = b - a;
    float len = length(ab);
    vec2 dir = len > 1e-4 ? ab / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    vec2 mid = (a + b) * 0.5;
    float startPad = (uCapRound > 0.5 ? hs : 0.0) + AA_PAD;
    float endPad = max((uJoinMode < 0.5) ? uMiterLimit * hs : 0.0, hs) + AA_PAD;
    float acrossPad = HEAD_HALF + hs + AA_PAD;
    float along = mix(-len * 0.5 - startPad, len * 0.5 + endPad, c01.x);
    float across = mix(-acrossPad, acrossPad, c01.y);
    p = mid + dir * along + nrm * across;
    va = vec4(a, b);
    vb = vec4(dir, len, 0.0);
    outKind = 3.0;
  } else {
    // point: filled screen-space disc, radius pointRadius CSS.
    vec2 c = toCss(aP0.xy);
    float r = uPointRadius;
    vec2 lo = c - vec2(r + AA_PAD);
    vec2 hi = c + vec2(r + AA_PAD);
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = mix(lo, hi, c01);
    va = vec4(c, r, r);
    outKind = 4.0;
  }

  vCss = p;
  vA = va;
  vB = vb;
  vColor = aColor;
  vKind = outKind;
  gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
}
`;
const PRIM_FRAG = `#version 300 es
precision highp float;

in vec2 vCss;
flat in vec4 vA;
flat in vec4 vB;
flat in vec4 vColor;
flat in float vKind;

uniform float uDpr;
uniform float uHalfStroke;
uniform float uMiterLimit;
uniform float uJoinMode; // 0 miter, 1 bevel, 2 round
uniform float uCapRound; // 0 butt, 1 round
uniform vec2 uM0;        // row 0 of camera (world -> CSS)
uniform vec2 uM1;        // row 1 of camera
uniform vec2 uInv0;      // inverse 2x2 row 0: world.x = dot(uInv0, screenDelta)
uniform vec2 uInv1;      // inverse 2x2 row 1
uniform vec2 uRectIG;    // (1/|grad_screen world.x|, 1/|grad_screen world.y|) for rects

out vec4 outColor;

const float HEAD_AXIAL = ${ARROW_HEAD_AXIAL.toFixed(2)};
const float HEAD_HALF = ${ARROW_HEAD_HALF.toFixed(2)};
const float HEAD_REACH = ${ARROW_HEAD_REACH.toFixed(2)};

float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

float sdBox2(vec2 p, vec2 halfSize) {
  vec2 q = abs(p) - halfSize;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

// Oriented butt-ended box around the segment a->b (half width hs).
float sdSegmentBox(vec2 p, vec2 a, vec2 b, float hs) {
  vec2 t = b - a;
  float l = length(t);
  vec2 u = l > 1e-4 ? t / l : vec2(1.0, 0.0);
  vec2 n = vec2(-u.y, u.x);
  vec2 r = p - a;
  return sdBox2(vec2(dot(r, u) - l * 0.5, dot(r, n)), vec2(l * 0.5, hs));
}

// Signed plane distance for one edge; outward = right normal when sgn > 0.
float planeEdge(vec2 p, vec2 a, vec2 b, float sgn) {
  vec2 t = b - a;
  float l = length(t);
  if (l < 1e-6) return -1e9;
  vec2 n = sgn > 0.0 ? vec2(t.y, -t.x) / l : vec2(-t.y, t.x) / l;
  return dot(n, p - a);
}

// Convex-polygon pseudo-SDF (max outward plane distance): exact zero set, unit
// gradient near every edge -> correct 1-device-px AA band; miter corners are
// naturally sharp.  Positive outside, negative inside.
float sdConvex4(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, d, sgn));
  dist = max(dist, planeEdge(p, d, a, sgn));
  return dist;
}

float sdTriangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, a, sgn));
  return dist;
}

// Specialised join SDFs: the two base edges (a->b, d->a / c->a) have length
// uHalfStroke, so only the miter arms (2) / bevel hypotenuse (1) need a sqrt.
float sdJoinMiter(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 e2 = d - c;
  float l2 = length(e2);
  dist = max(dist, dot(vec2(e2.y, -e2.x) * (sg / max(l2, 1e-6)), p - c));
  vec2 t3 = a - d;
  dist = max(dist, dot(vec2(t3.y, -t3.x) * (sg / hs), p - d));
  return dist;
}

float sdJoinBevel(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 t2 = a - c;
  dist = max(dist, dot(vec2(t2.y, -t2.x) * (sg / hs), p - c));
  return dist;
}

void main() {
  int k = int(vKind + 0.5);
  float hs = uHalfStroke;
  float aa = 1.0 / uDpr;
  float cov = 0.0;
  vec2 rel = vCss - vA.xy;

  if (k == 0) {
    // rect: inverse affine -> world offset; slight rounded corners with a
    // screen-constant radius (2.5 CSS px, does not grow when zooming in).
    // The world distance is scaled by the screen-space length of the SDF
    // gradient, so straight edges stay exact under rotation / mirror / shear.
    vec2 q = vec2(uInv0.x * rel.x + uInv0.y * rel.y, uInv1.x * rel.x + uInv1.y * rel.y);
    float sx = length(vec2(uM0.x, uM1.x));
    float sy = length(vec2(uM0.y, uM1.y));
    float rr = min(2.5 / max(0.5 * (sx + sy), 1e-6), min(vA.z, vA.w));
    vec2 dq = abs(q) - (vA.zw - rr);
    vec2 dqc = max(dq, 0.0);
    float dW = length(dqc) + min(max(dq.x, dq.y), 0.0) - rr;
    vec2 gdir;
    if (dqc.x > 0.0 || dqc.y > 0.0) {
      gdir = normalize(vec2((q.x >= 0.0 ? 1.0 : -1.0) * dqc.x, (q.y >= 0.0 ? 1.0 : -1.0) * dqc.y));
    } else {
      gdir = dq.x >= dq.y ? vec2(q.x >= 0.0 ? 1.0 : -1.0, 0.0) : vec2(0.0, q.y >= 0.0 ? 1.0 : -1.0);
    }
    float d = dW * length(vec2(dot(uM0, gdir), dot(uM1, gdir)));
    if (hs > 0.0) cov = clamp(0.5 - (abs(d) - hs) / aa, 0.0, 1.0);
  } else if (k == 1) {
    // ellipse/circle: inverse affine -> world normalised gradient distance
    vec2 ab = vA.zw;
    float rx = max(ab.x, 1e-4);
    float ry = max(ab.y, 1e-4);
    vec2 q = vec2(uInv0.x * rel.x + uInv0.y * rel.y, uInv1.x * rel.x + uInv1.y * rel.y);
    vec2 s = vec2(q.x / rx, q.y / ry);
    float rho = length(s);
    if (rho > 1e-5 && hs > 0.0) {
      // d = g / |grad_screen g|, computed as (rho-1)*rho / |Minv^T * (q/r^2)|
      vec2 q2 = vec2(q.x / (rx * rx), q.y / (ry * ry));
      vec2 h = vec2(uInv0.x * q2.x + uInv1.x * q2.y, uInv0.y * q2.x + uInv1.y * q2.y);
      float d = (rho - 1.0) * rho / max(length(h), 1e-9);
      cov = clamp(0.5 - (abs(d) - hs) / aa, 0.0, 1.0);
    }
  } else if (k == 2) {
    // line
    if (hs > 0.0) {
      vec2 a = vA.xy;
      vec2 b = vA.zw;
      if (uCapRound > 0.5) {
        cov = clamp(0.5 - (sdSegment(vCss, a, b) - hs) / aa, 0.0, 1.0);
      } else {
        vec2 dir = vB.xy;
        float len = vB.z;
        vec2 nrm = vec2(-dir.y, dir.x);
        vec2 r = vCss - a;
        float d = sdBox2(vec2(dot(r, dir) - len * 0.5, dot(r, nrm)), vec2(len * 0.5, hs));
        cov = clamp(0.5 - d / aa, 0.0, 1.0);
      }
    }
  } else if (k == 3) {
    // arrow_line: shaft + wing boxes + tip join (+ round caps)
    if (hs > 0.0) {
      vec2 a = vA.xy;
      vec2 b = vA.zw;
      vec2 dir = vB.xy;
      float len = vB.z;
      vec2 nrm = vec2(-dir.y, dir.x);
      vec2 w1 = b - dir * HEAD_AXIAL - nrm * HEAD_HALF;
      vec2 w2 = b - dir * HEAD_AXIAL + nrm * HEAD_HALF;
      // |b - w1| = |w2 - b| = HEAD_REACH (10) exactly -> unit directions w/o sqrt
      vec2 u1 = (b - w1) * (1.0 / HEAD_REACH);
      vec2 u2 = (w2 - b) * (1.0 / HEAD_REACH);
      vec2 nn1 = vec2(-u1.y, u1.x);
      vec2 nn2 = vec2(-u2.y, u2.x);

      float dmin;
      if (uCapRound > 0.5) dmin = sdSegment(vCss, a, b) - hs;
      else {
        vec2 r = vCss - a;
        dmin = sdBox2(vec2(dot(r, dir) - len * 0.5, dot(r, nrm)), vec2(len * 0.5, hs));
      }

      // wing rectangles (butt ends, half length 5) — join polygon fills the tip
      {
        vec2 r = vCss - w1;
        dmin = min(dmin, sdBox2(vec2(dot(r, u1) - 5.0, dot(r, nn1)), vec2(5.0, hs)));
      }
      {
        vec2 r = vCss - b;
        dmin = min(dmin, sdBox2(vec2(dot(r, u2) - 5.0, dot(r, nn2)), vec2(5.0, hs)));
      }

      if (uJoinMode > 1.5) {
        dmin = min(dmin, length(vCss - b) - hs);
      } else {
        float cr = u1.x * u2.y - u1.y * u2.x;
        vec2 n1 = cr > 0.0 ? vec2(u1.y, -u1.x) : vec2(-u1.y, u1.x);
        vec2 n2 = cr > 0.0 ? vec2(u2.y, -u2.x) : vec2(-u2.y, u2.x);
        float dn = dot(n1, n2);
        vec2 pA = b + n1 * hs;
        vec2 pB = b + n2 * hs;
        float cosHalf = sqrt(max(0.5 * (1.0 + dn), 1e-8));
        float ratio = 1.0 / cosHalf;
        bool useMiter = (uJoinMode < 0.5) && (ratio <= uMiterLimit);
        if (useMiter) {
          vec2 M = b + (n1 + n2) * hs / max(1.0 + dn, 1e-3);
          dmin = min(dmin, sdJoinMiter(vCss, b, pA, M, pB));
        } else {
          dmin = min(dmin, sdJoinBevel(vCss, b, pA, pB));
        }
      }

      if (uCapRound > 0.5) {
        dmin = min(dmin, min(length(vCss - w1) - hs, length(vCss - w2) - hs));
      }
      cov = clamp(0.5 - dmin / aa, 0.0, 1.0);
    }
  } else {
    // point: filled screen-space disc
    float d = length(rel) - vA.z;
    cov = clamp(0.5 - d / aa, 0.0, 1.0);
  }

  if (cov < 0.002) discard;
  float a = vColor.a * cov;
  outColor = vec4(vColor.rgb * a, a); // premultiplied RGBA
}
`;
// ---------------------------------------------------------------------------
// GLSL — path layer (one instanced quad per edge / join / disk)
// ---------------------------------------------------------------------------
const PATH_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aP0;   // edge: a.xy,b.zw | join: prev.xy,cur.zw | disk: c.xy
layout(location = 1) in vec2 aNext; // join: next.xy
layout(location = 2) in vec2 aInfo; // kind, hidden
layout(location = 3) in vec4 aColor;

uniform vec2 uM0;
uniform vec2 uM1;
uniform vec2 uT;
uniform vec2 uViewport;
uniform float uHalfStroke;
uniform float uMiterLimit;
uniform float uJoinMode; // 0 miter, 1 bevel, 2 round

out vec2 vCss;
flat out vec4 vA;
flat out vec4 vB;
flat out vec4 vColor;
flat out float vKind;
flat out vec4 vD;

const float AA_PAD = ${AA_PAD.toFixed(2)};

vec2 toCss(vec2 w) { return vec2(dot(uM0, w), dot(uM1, w)) + uT; }

void main() {
  float kind = aInfo.x;
  if (aInfo.y > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = kind;
    return;
  }
  vec2 c01 = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  float hs = uHalfStroke;
  float pad = hs + AA_PAD;
  vec2 p;

  if (kind < 1.5) {
    // edge rectangle (kind 0) / capsule (kind 1)
    vec2 a = toCss(aP0.xy);
    vec2 b = toCss(aP0.zw);
    float reach = hs + AA_PAD;
    vec2 lo = min(a, b) - reach;
    vec2 hi = max(a, b) + reach;
    if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    vec2 d = b - a;
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    // Butt rectangle: the band ends exactly at the endpoints, so the quad only
    // needs AA_PAD past each end (round capsules extend hs further).
    float alongPad = kind < 0.5 ? AA_PAD : (hs + AA_PAD);
    float along = mix(-alongPad, len + alongPad, c01.x);
    float across = mix(-(hs + AA_PAD), hs + AA_PAD, c01.y);
    p = a + dir * along + nrm * across;
    vCss = p;
    vA = vec4(a, b);
    vB = vec4(0.0);
    vD = vec4(dir, len, 0.0);
    vKind = kind;
    vColor = aColor;
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    return;
  }

  if (kind < 2.5) {
    // disk (round join / round cap)
    vec2 c = toCss(aP0.xy);
    float r = hs + pad;
    if (c.x + r < 0.0 || c.x - r > uViewport.x || c.y + r < 0.0 || c.y - r > uViewport.y) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = kind;
      return;
    }
    p = c + (c01 * 2.0 - 1.0) * r;
    vCss = p;
    vA = vec4(c, hs, 0.0);
    vB = vec4(0.0);
    vD = vec4(0.0);
    vKind = 2.0;
    vColor = aColor;
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    return;
  }

  // join (miter or bevel; miter limit decided in screen space)
  vec2 prev = toCss(aP0.xy);
  vec2 cur = toCss(aP0.zw);
  vec2 next = toCss(aNext.xy);
  vec2 d1 = cur - prev;
  vec2 d2 = next - cur;
  float l1 = length(d1);
  float l2 = length(d2);
  vec2 u1 = l1 > 1e-5 ? d1 / l1 : vec2(1.0, 0.0);
  vec2 u2 = l2 > 1e-5 ? d2 / l2 : vec2(1.0, 0.0);
  float cr = u1.x * u2.y - u1.y * u2.x;
  float dt = dot(u1, u2);
  if (abs(cr) < 1e-5 && dt > 0.0) {
    // straight in screen space: butt ends meet; nothing to fill
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = 3.0;
    return;
  }
  if (dt < -0.99) {
    // hairpin: fall back to a round join disk
    float rr = hs + pad;
    if (cur.x + rr < 0.0 || cur.x - rr > uViewport.x || cur.y + rr < 0.0 || cur.y - rr > uViewport.y) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vKind = 2.0;
      return;
    }
    p = cur + (c01 * 2.0 - 1.0) * rr;
    vCss = p;
    vA = vec4(cur, hs, 0.0);
    vB = vec4(0.0);
    vD = vec4(0.0);
    vKind = 2.0;
    vColor = aColor;
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    return;
  }
  vec2 n1 = cr > 0.0 ? vec2(u1.y, -u1.x) : vec2(-u1.y, u1.x);
  vec2 n2 = cr > 0.0 ? vec2(u2.y, -u2.x) : vec2(-u2.y, u2.x);
  float dn = dot(n1, n2);
  vec2 pA = cur + n1 * hs;
  vec2 pB = cur + n2 * hs;
  float cosHalf = sqrt(max(0.5 * (1.0 + dn), 1e-8));
  float ratio = 1.0 / cosHalf;
  bool useMiter = (uJoinMode < 0.5) && (ratio <= uMiterLimit);
  vec2 M = cur;
  if (useMiter) {
    M = cur + (n1 + n2) * hs / max(1.0 + dn, 1e-3);
  }
  // Tight screen AABB of the join polygon (+ AA_PAD) — a long miter spike only
  // covers its actual (thin) area instead of a big square around the vertex.
  vec2 lo = min(min(cur, pA), pB);
  vec2 hi = max(max(cur, pA), pB);
  if (useMiter) {
    lo = min(lo, M);
    hi = max(hi, M);
  }
  lo -= AA_PAD;
  hi += AA_PAD;
  if (lo.x > uViewport.x || hi.x < 0.0 || lo.y > uViewport.y || hi.y < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vKind = useMiter ? 4.0 : 3.0;
    return;
  }
  p = mix(lo, hi, c01);
  vCss = p;
  if (useMiter) {
    vA = vec4(pA, M);
    vB = vec4(pB, cur);
    vKind = 4.0;
  } else {
    vA = vec4(pA, cur);
    vB = vec4(pB, 0.0, 0.0);
    vKind = 3.0;
  }
  vD = vec4(0.0);
  vColor = aColor;
  gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
}
`;
const PATH_FRAG = `#version 300 es
precision highp float;

in vec2 vCss;
flat in vec4 vA;
flat in vec4 vB;
flat in vec4 vColor;
flat in float vKind;
flat in vec4 vD;

uniform float uDpr;
uniform float uHalfStroke;
out vec4 outColor;

float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

float sdBox2(vec2 p, vec2 halfSize) {
  vec2 q = abs(p) - halfSize;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

float planeEdge(vec2 p, vec2 a, vec2 b, float sgn) {
  vec2 t = b - a;
  float l = length(t);
  if (l < 1e-6) return -1e9;
  vec2 n = sgn > 0.0 ? vec2(t.y, -t.x) / l : vec2(-t.y, t.x) / l;
  return dot(n, p - a);
}

float sdConvex4(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, d, sgn));
  dist = max(dist, planeEdge(p, d, a, sgn));
  return dist;
}

float sdTriangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sgn = area >= 0.0 ? 1.0 : -1.0;
  float dist = planeEdge(p, a, b, sgn);
  dist = max(dist, planeEdge(p, b, c, sgn));
  dist = max(dist, planeEdge(p, c, a, sgn));
  return dist;
}

// Specialised join SDFs: the two base edges (a->b, d->a / c->a) have length
// uHalfStroke, so only the miter arms (2) / bevel hypotenuse (1) need a sqrt.
float sdJoinMiter(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  float area = cross2(b - a, c - a) + cross2(c - a, d - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 e2 = d - c;
  float l2 = length(e2);
  dist = max(dist, dot(vec2(e2.y, -e2.x) * (sg / max(l2, 1e-6)), p - c));
  vec2 t3 = a - d;
  dist = max(dist, dot(vec2(t3.y, -t3.x) * (sg / hs), p - d));
  return dist;
}

float sdJoinBevel(vec2 p, vec2 a, vec2 b, vec2 c) {
  float area = cross2(b - a, c - a);
  float sg = area >= 0.0 ? 1.0 : -1.0;
  float hs = max(uHalfStroke, 1e-6);
  vec2 t0 = b - a;
  float dist = dot(vec2(t0.y, -t0.x) * (sg / hs), p - a);
  vec2 e1 = c - b;
  float l1 = length(e1);
  dist = max(dist, dot(vec2(e1.y, -e1.x) * (sg / max(l1, 1e-6)), p - b));
  vec2 t2 = a - c;
  dist = max(dist, dot(vec2(t2.y, -t2.x) * (sg / hs), p - c));
  return dist;
}

void main() {
  if (uHalfStroke <= 0.0) discard;
  int k = int(vKind + 0.5);
  float hs = uHalfStroke;
  float aa = 1.0 / uDpr;
  float d;

  if (k == 0) {
    // butt-end edge rectangle
    vec2 a = vA.xy;
    vec2 u = vD.xy;
    float len = vD.z;
    vec2 n = vec2(-u.y, u.x);
    vec2 r = vCss - a;
    d = sdBox2(vec2(dot(r, u) - len * 0.5, dot(r, n)), vec2(len * 0.5, hs));
  } else if (k == 1) {
    d = sdSegment(vCss, vA.xy, vA.zw) - hs;
  } else if (k == 2) {
    d = length(vCss - vA.xy) - vA.z;
  } else if (k == 3) {
    // bevel triangle: [cur, pA, pB]
    d = sdJoinBevel(vCss, vA.zw, vA.xy, vB.xy);
  } else {
    // miter quad: [cur, pA, M, pB]
    d = sdJoinMiter(vCss, vB.zw, vA.xy, vA.zw, vB.xy);
  }

  float cov = clamp(0.5 - d / aa, 0.0, 1.0);
  if (cov < 0.002) discard;
  float a = vColor.a * cov;
  outColor = vec4(vColor.rgb * a, a);
}
`;
const PRIM_UNIFORMS = [
    "uM0", "uM1", "uT", "uViewport", "uHalfStroke", "uPointRadius", "uMiterLimit", "uJoinMode", "uCapRound",
    "uDpr", "uInv0", "uInv1", "uRectIG",
];
const PATH_UNIFORMS = ["uM0", "uM1", "uT", "uViewport", "uHalfStroke", "uMiterLimit", "uJoinMode", "uDpr"];
const IDENTITY_CAMERA = { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 };
const JOIN_MODE = { miter: 0, bevel: 1, round: 2 };
function round3(x) {
    return Math.round(x * 1000) / 1000;
}
function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error("ShapeRenderer shader compile failed: " + log);
    }
    return sh;
}
function linkProgram(gl, vsSrc, fsSrc, uniformNames) {
    const prog = gl.createProgram();
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.deleteProgram(prog);
        throw new Error("ShapeRenderer program link failed: " + log);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    const u = {};
    for (const n of uniformNames)
        u[n] = gl.getUniformLocation(prog, n);
    return { prog, u };
}
class ShapeRenderer {
    constructor(canvas, options = {}) {
        if (!canvas)
            throw new Error("ShapeRenderer: a canvas is required");
        this.canvas = canvas;
        this._options = options;
        const sw = Number(options.strokeWidth);
        const pr = Number(options.pointRadius);
        this._strokeWidth = Number.isFinite(sw) ? Math.max(0, sw) : 2;
        this._pointRadius = Number.isFinite(pr) ? Math.max(0, pr) : 6;
        this._halfStroke = this._strokeWidth / 2;
        this._defaultColor = options.defaultColor || DEFAULT_COLOR;
        const styleRaw = { ...(options.strokeStyle && typeof options.strokeStyle === "object" ? options.strokeStyle : {}) };
        if (options.join !== undefined)
            styleRaw.join = options.join;
        if (options.cap !== undefined)
            styleRaw.cap = options.cap;
        if (options.miterLimit !== undefined)
            styleRaw.miterLimit = options.miterLimit;
        this._style = normalizeStrokeStyle(styleRaw, DEFAULT_STROKE_STYLE);
        this._join = this._style.join;
        this._cap = this._style.cap;
        this._miterLimit = this._style.miterLimit;
        this._cssW = 0;
        this._cssH = 0;
        this._dpr = 1;
        this._pixelRatio = 1;
        this._cam = readCamera(IDENTITY_CAMERA);
        // shape state
        this._shapes = new Map(); // key -> record
        this._slotToRecord = []; // primitive slot -> record (dense 0..primCount-1)
        this._primCount = 0;
        this._pathRecords = []; // path shapes in insertion order (contiguous instance ranges)
        this._hiddenCount = 0;
        this._hiddenPrimCount = 0;
        // primitive GPU mirrors / capacity: 24 B per instance
        this._primCap = 0;
        this._primPos = new Float32Array(0); // 4 floats: x0,y0,x1,y1
        this._primAux = new Uint8Array(0); // 8 bytes: kind, hidden, 0, 0, r, g, b, a
        // CPU-only conservative bounding circles (cx, cy, R world) for cheap
        // viewport-visibility statistics; never uploaded to the GPU.
        this._primCircle = new Float32Array(0);
        this._primCirclesDirty = false;
        this._primAnchorBounds = null; // [minX,minY,maxX,maxY] of interior anchors (world)
        this._hiddenPathInstTotal = 0;
        // path GPU mirrors / capacity: 30 B per instance
        this._pathCap = 0;
        this._pathPos = new Float32Array(0); // 4 floats: a.xy,b.zw | prev.xy,cur.zw | c.xy
        this._pathNext = new Float32Array(0); // 2 floats: next.xy
        this._pathInfo = new Uint8Array(0); // 2 bytes: kind, hidden
        this._pathColor = new Uint8Array(0); // 4 bytes: rgba
        this._pathInstCount = 0;
        this._pathEdgeInstTotal = 0;
        this._pathJoinInstTotal = 0;
        // accounting
        this._bufferUploads = 0;
        this._bytesUploaded = 0;
        this._pathRebuilds = 0;
        this._lastPathRebuildMs = 0;
        this._contextLost = false;
        this._destroyed = false;
        this._stats = {
            shapeCount: 0,
            primitiveShapes: 0,
            pathShapes: 0,
            hiddenCount: 0,
            hiddenPrimitiveCount: 0,
            primitiveInstances: 0,
            primitiveInstancesTotal: 0,
            visiblePrimitiveInstances: 0,
            culledPrimitiveInstances: 0,
            pathInstances: 0,
            pathVertices: 0,
            pathInstancesTotal: 0,
            pathEdgeInstancesTotal: 0,
            pathJoinInstancesTotal: 0,
            pathShapesDrawn: 0,
            visiblePathInstances: 0,
            visiblePathShapes: 0,
            culledPathInstances: 0,
            hiddenPathInstances: 0,
            drawCalls: 0,
            gpuBytes: 0,
            bufferUploads: 0,
            bytesUploaded: 0,
            lastRenderMs: 0,
            pathRebuilds: 0,
            lastPathRebuildMs: 0,
            strokeWidth: this._strokeWidth,
            pointRadius: this._pointRadius,
            join: this._join,
            cap: this._cap,
            miterLimit: this._miterLimit,
            dpr: 1,
            cssW: 0,
            cssH: 0,
            contextLost: false,
        };
        const gl = canvas.getContext("webgl2", {
            alpha: true,
            antialias: false, // analytic AA in the shaders
            depth: false,
            stencil: false,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
            powerPreference: "high-performance",
            desynchronized: false,
        });
        if (!gl)
            throw new Error("ShapeRenderer: WebGL2 is not available");
        this._gl = gl;
        this.gl = gl; // public alias for test/debug probes (read-only use)
        this._onContextLost = (e) => {
            if (e && typeof e.preventDefault === "function")
                e.preventDefault();
            this._contextLost = true;
            this._stats.contextLost = true;
        };
        this._onContextRestored = () => {
            if (this._destroyed)
                return;
            try {
                this._contextLost = false;
                this._stats.contextLost = false;
                this._initGL();
                this._restoreAfterContextLoss();
            }
            catch (err) {
                this._contextLost = true;
                this._stats.contextLost = true;
                if (typeof console !== "undefined")
                    console.error("[ShapeRenderer] context restore failed", err);
            }
        };
        canvas.addEventListener("webglcontextlost", this._onContextLost, false);
        canvas.addEventListener("webglcontextrestored", this._onContextRestored, false);
        this._initGL();
        this._syncCounts();
    }
    // -------------------------------------------------------------------------
    // GL setup / restore
    // -------------------------------------------------------------------------
    _initGL() {
        const gl = this._gl;
        this._prim = linkProgram(gl, PRIM_VERT, PRIM_FRAG, PRIM_UNIFORMS);
        this._path = linkProgram(gl, PATH_VERT, PATH_FRAG, PATH_UNIFORMS);
        const makeBuf = () => {
            const b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW);
            return b;
        };
        this._primPosBuf = makeBuf();
        this._primAuxBuf = makeBuf();
        this._pathPosBuf = makeBuf();
        this._pathNextBuf = makeBuf();
        this._pathInfoBuf = makeBuf();
        this._pathColorBuf = makeBuf();
        // --- primitive VAO: pos (vec4 f32, 16 B stride) + aux (kind/hidden u8×2, rgba u8×4; 8 B stride) ---
        const primVao = gl.createVertexArray();
        gl.bindVertexArray(primVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
        gl.vertexAttribDivisor(0, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, false, 8, 0); // kind, hidden (0..255 as float)
        gl.vertexAttribDivisor(1, 1);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 8, 4); // rgba
        gl.vertexAttribDivisor(2, 1);
        this._primVao = primVao;
        // --- path VAO: pos(16B) + next(8B) + info(2B) + color(4B) ---
        const pathVao = gl.createVertexArray();
        gl.bindVertexArray(pathVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathPosBuf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
        gl.vertexAttribDivisor(0, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathNextBuf);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 8, 0);
        gl.vertexAttribDivisor(1, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.UNSIGNED_BYTE, false, 2, 0);
        gl.vertexAttribDivisor(2, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 4, 0);
        gl.vertexAttribDivisor(3, 1);
        this._pathVao = pathVao;
        gl.bindVertexArray(null);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DITHER);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.clearColor(0, 0, 0, 0);
        gl.viewport(0, 0, this.canvas.width || 1, this.canvas.height || 1);
    }
    _restoreAfterContextLoss() {
        const gl = this._gl;
        if (this._primCap > 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._primPos, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._primAux, gl.DYNAMIC_DRAW);
            this._bufferUploads += 2;
            this._bytesUploaded += this._primPos.byteLength + this._primAux.byteLength;
        }
        if (this._pathCap > 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathPosBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathPos, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathNextBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathNext, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathInfo, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathColor, gl.DYNAMIC_DRAW);
            this._bufferUploads += 4;
            this._bytesUploaded += this._pathPos.byteLength + this._pathNext.byteLength + this._pathInfo.byteLength + this._pathColor.byteLength;
        }
        if (this._cssW > 0 && this._cssH > 0) {
            gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        }
        this._updateAccounting();
    }
    // -------------------------------------------------------------------------
    // View / resize / stroke style
    // -------------------------------------------------------------------------
    resize(cssW, cssH, dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1) {
        const w = Math.max(0, Number.isFinite(+cssW) ? +cssW : 0);
        const h = Math.max(0, Number.isFinite(+cssH) ? +cssH : 0);
        const ratio = Number.isFinite(+dpr) && +dpr > 0 ? +dpr : 1;
        this._cssW = w;
        this._cssH = h;
        this._dpr = ratio;
        const pw = Math.max(1, Math.round(w * ratio));
        const ph = Math.max(1, Math.round(h * ratio));
        if (this.canvas.width !== pw)
            this.canvas.width = pw;
        if (this.canvas.height !== ph)
            this.canvas.height = ph;
        this._pixelRatio = w > 0 ? pw / w : ratio;
        if (this._gl && !this._contextLost)
            this._gl.viewport(0, 0, pw, ph);
        this._stats.dpr = ratio;
        this._stats.cssW = w;
        this._stats.cssH = h;
        return this;
    }
    /** cam: {m00,m01,m10,m11,tx,ty} world(image px) -> CSS px (cameraFromOsd). */
    setCamera(cam) {
        this._cam = readCamera(cam);
        return this;
    }
    getCamera() {
        return { ...this._cam };
    }
    /** Update stroke join/cap/miterLimit.  Miter limit changes need no rebuild. */
    setStrokeStyle(style) {
        if (!style || typeof style !== "object")
            return this.getStrokeStyle();
        const prev = this._style;
        const next = normalizeStrokeStyle(style, prev);
        this._style = next;
        this._join = next.join;
        this._cap = next.cap;
        this._miterLimit = next.miterLimit;
        this._stats.join = next.join;
        this._stats.cap = next.cap;
        this._stats.miterLimit = next.miterLimit;
        // Geometry depends on join/cap; switching miter <-> bevel only changes a
        // uniform (both emit join instances), and miterLimit is a pure uniform.
        const joinGeometryChanged = (prev.join === "round") !== (next.join === "round");
        const capChanged = prev.cap !== next.cap;
        if (prev.join !== next.join || prev.cap !== next.cap || prev.miterLimit !== next.miterLimit) {
            this._primCirclesDirty = true; // arrow bounding circles depend on join/miterLimit
        }
        if ((joinGeometryChanged || capChanged) && this._pathRecords.length > 0)
            this._rebuildPaths();
        return this.getStrokeStyle();
    }
    getStrokeStyle() {
        return { join: this._join, cap: this._cap, miterLimit: this._miterLimit };
    }
    get strokeStyle() {
        return this.getStrokeStyle();
    }
    // -------------------------------------------------------------------------
    // Stats / accounting
    // -------------------------------------------------------------------------
    _updateAccounting() {
        const st = this._stats;
        st.gpuBytes = this._primCap * PRIM_INSTANCE_BYTES + this._pathCap * PATH_INSTANCE_BYTES;
        st.bufferUploads = this._bufferUploads;
        st.bytesUploaded = this._bytesUploaded;
        st.pathRebuilds = this._pathRebuilds;
        st.lastPathRebuildMs = this._lastPathRebuildMs;
        st.strokeWidth = this._strokeWidth;
        st.pointRadius = this._pointRadius;
        st.join = this._join;
        st.cap = this._cap;
        st.miterLimit = this._miterLimit;
        st.contextLost = this._contextLost;
        st.pathInstancesTotal = this._pathInstCount;
        st.pathEdgeInstancesTotal = this._pathEdgeInstTotal;
        st.pathJoinInstancesTotal = this._pathJoinInstTotal;
    }
    _syncCounts() {
        // Hidden counters are maintained incrementally (O(1)); path instance counts
        // are refreshed by _rebuildPaths().
        if (this._hiddenCount < 0)
            this._hiddenCount = 0;
        if (this._hiddenPrimCount < 0)
            this._hiddenPrimCount = 0;
        const st = this._stats;
        st.shapeCount = this._shapes.size;
        st.primitiveShapes = this._primCount;
        st.pathShapes = this._pathRecords.length;
        st.hiddenCount = this._hiddenCount;
        st.hiddenPrimitiveCount = this._hiddenPrimCount;
        st.hiddenPathInstances = this._hiddenPathInstTotal;
        st.primitiveInstancesTotal = this._primCount;
        st.primitiveInstances = this._primCount - this._hiddenPrimCount;
        st.pathInstancesTotal = this._pathInstCount;
        st.pathEdgeInstancesTotal = this._pathEdgeInstTotal;
        st.pathJoinInstancesTotal = this._pathJoinInstTotal;
        this._updateAccounting();
    }
    getStats() {
        return { ...this._stats };
    }
    // -------------------------------------------------------------------------
    // Records & primitive capacity (24 B / instance)
    // -------------------------------------------------------------------------
    _makeRecord(shape) {
        const type = shape.type;
        if (isPrimitiveType(type)) {
            const p = shapeToPrimitive(shape, { hidden: false, defaultColor: this._defaultColor });
            if (!p)
                return null;
            return {
                key: keyOf(shape.id),
                id: shape.id,
                type,
                category: "primitive",
                shape,
                hidden: false,
                slot: -1,
                pos: p.pos,
                color: p.color,
            };
        }
        if (isPathType(type)) {
            const ex = extractPath(shape);
            if (!ex)
                return null;
            const rgba = colorToRgba(shape.color === undefined || shape.color === null ? this._defaultColor : shape.color, colorToRgba(this._defaultColor));
            return {
                key: keyOf(shape.id),
                id: shape.id,
                type,
                category: "path",
                shape,
                hidden: false,
                pts: ex.pts,
                n: ex.n,
                closed: ex.closed,
                edgeCount: ex.edgeCount,
                bbox: ex.bbox,
                color: [rgba[0], rgba[1], rgba[2], rgba[3]],
                instStart: 0,
                instCount: 0,
                edgeInst: 0,
                joinInst: 0,
            };
        }
        return null;
    }
    _ensurePrimCapacity(n) {
        if (n <= this._primCap)
            return false;
        let cap = this._primCap || 64;
        while (cap < n)
            cap *= 2;
        const pos = new Float32Array(cap * 4);
        pos.set(this._primPos.subarray(0, this._primCount * 4));
        const aux = new Uint8Array(cap * 8);
        aux.set(this._primAux.subarray(0, this._primCount * 8));
        this._primPos = pos;
        this._primAux = aux;
        this._primCircle = new Float32Array(cap * 3);
        this._primCap = cap;
        return true;
    }
    _uploadPrimAll() {
        const gl = this._gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, this._primPos, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf);
        gl.bufferData(gl.ARRAY_BUFFER, this._primAux, gl.DYNAMIC_DRAW);
        this._bufferUploads += 2;
        this._bytesUploaded += this._primPos.byteLength + this._primAux.byteLength;
    }
    _uploadPrimRange(slot, count) {
        if (count <= 0)
            return;
        const gl = this._gl;
        const p0 = slot * 4;
        const p1 = p0 + count * 4;
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primPosBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, p0 * 4, this._primPos.subarray(p0, p1));
        const a0 = slot * 8;
        const a1 = a0 + count * 8;
        gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, a0, this._primAux.subarray(a0, a1));
        this._bufferUploads += 2;
        this._bytesUploaded += (p1 - p0) * 4 + (a1 - a0);
    }
    _writePrimitive(slot, pos, color, kind, hidden) {
        const p = slot * 4;
        this._primPos[p] = pos[0];
        this._primPos[p + 1] = pos[1];
        this._primPos[p + 2] = pos[2];
        this._primPos[p + 3] = pos[3];
        const a = slot * 8;
        this._primAux[a] = kind;
        this._primAux[a + 1] = hidden ? 1 : 0;
        this._primAux[a + 2] = 0;
        this._primAux[a + 3] = 0;
        this._primAux[a + 4] = color[0];
        this._primAux[a + 5] = color[1];
        this._primAux[a + 6] = color[2];
        this._primAux[a + 7] = color[3];
    }
    _appendPrimitives(recs) {
        const n = recs.length;
        if (!n)
            return;
        const start = this._primCount;
        const grew = this._ensurePrimCapacity(start + n);
        const posArr = this._primPos;
        const aux = this._primAux;
        const slots = this._slotToRecord;
        for (let i = 0; i < n; i++) {
            const rec = recs[i];
            const slot = start + i;
            this._primCount = slot + 1;
            rec.slot = slot;
            slots[slot] = rec;
            const p = rec.pos;
            const c = rec.color;
            const o = slot * 4;
            posArr[o] = p[0];
            posArr[o + 1] = p[1];
            posArr[o + 2] = p[2];
            posArr[o + 3] = p[3];
            const a = slot * 8;
            aux[a] = rec.kind;
            aux[a + 1] = 0;
            aux[a + 2] = 0;
            aux[a + 3] = 0;
            aux[a + 4] = c[0];
            aux[a + 5] = c[1];
            aux[a + 6] = c[2];
            aux[a + 7] = c[3];
            rec.pos = null;
            rec.color = null;
        }
        this._primCirclesDirty = true;
        if (grew)
            this._uploadPrimAll();
        else
            this._uploadPrimRange(start, n);
    }
    // -------------------------------------------------------------------------
    // Path layer rebuild (single instanced draw, GPU culling + hidden flags)
    // -------------------------------------------------------------------------
    /** Polygon and curved paths always use small round joins so bends are not sharp. */
    _pathStyleFor(rec) {
        if (rec && (rec.type === "polygon" || rec.type === "path" || rec.type === "closed_path") && this._style.join !== "round") {
            return { ...this._style, join: "round" };
        }
        return this._style;
    }
    _rebuildPaths() {
        const t0 = performance.now();
        this._pathRebuilds++;
        const out = { pos: this._pathPos, next: this._pathNext, info: this._pathInfo, color: this._pathColor };
        // Screen-constant corner fillet for polygon / path / closed_path.  The
        // radius is 2.5 CSS px; rebuilds when the camera scale changed enough.
        const cam = this._cam;
        const camScale = cam ? Math.max(1e-6, 0.5 * ((cam.sx || 0) + (cam.sy || 0))) : 1;
        this._pathRoundScale = camScale;
        const cornerRadius = 2.5 / camScale;
        // upper bound for allocation
        let upper = 0;
        for (const rec of this._pathRecords) {
            let n = rec.n;
            if (n >= 3 && (rec.type === "polygon" || rec.type === "path" || rec.type === "closed_path")) {
                const r = roundPathCorners(rec.pts, n, rec.closed, cornerRadius);
                rec.rpts = r.pts;
                rec.rn = r.n;
                n = r.n;
            }
            else {
                rec.rpts = rec.pts;
                rec.rn = n;
            }
            upper += pathInstanceCount(n, rec.closed, this._pathStyleFor(rec));
        }
        if (upper > this._pathCap) {
            let cap = this._pathCap || 256;
            while (cap < upper)
                cap *= 2;
            this._pathPos = new Float32Array(cap * 4);
            this._pathNext = new Float32Array(cap * 2);
            this._pathInfo = new Uint8Array(cap * 2);
            this._pathColor = new Uint8Array(cap * 4);
            this._pathCap = cap;
            out.pos = this._pathPos;
            out.next = this._pathNext;
            out.info = this._pathInfo;
            out.color = this._pathColor;
        }
        let cursor = 0;
        let edgeTotal = 0;
        let joinTotal = 0;
        let hiddenPathInst = 0;
        for (const rec of this._pathRecords) {
            rec.instStart = cursor;
            const pts = rec.rpts || rec.pts;
            const n = rec.rn || rec.n;
            const count = n >= 2 ? writePathShape(pts, n, rec.closed, rec.color, this._pathStyleFor(rec), rec.hidden, out, cursor) : 0;
            rec.instCount = count;
            cursor += count;
            const edgeInst = Math.min(rec.closed ? n : Math.max(0, n - 1), count);
            rec.edgeInst = edgeInst;
            rec.joinInst = count - edgeInst;
            edgeTotal += rec.edgeInst;
            joinTotal += rec.joinInst;
            if (rec.hidden)
                hiddenPathInst += count;
        }
        this._pathInstCount = cursor;
        this._pathEdgeInstTotal = edgeTotal;
        this._pathJoinInstTotal = joinTotal;
        this._hiddenPathInstTotal = hiddenPathInst;
        const gl = this._gl;
        if (!this._contextLost) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathPosBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathPos, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathNextBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathNext, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathInfo, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._pathColorBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this._pathColor, gl.DYNAMIC_DRAW);
            this._bufferUploads += 4;
            this._bytesUploaded += this._pathPos.byteLength + this._pathNext.byteLength + this._pathInfo.byteLength + this._pathColor.byteLength;
        }
        this._lastPathRebuildMs = round3(performance.now() - t0);
        this._stats.pathRebuilds = this._pathRebuilds;
        this._stats.lastPathRebuildMs = this._lastPathRebuildMs;
        this._syncCounts();
    }
    // -------------------------------------------------------------------------
    // Public mutation API
    // -------------------------------------------------------------------------
    addShape(shape) {
        return this.addShapes([shape]) > 0;
    }
    addShapes(shapes) {
        if (this._destroyed || !shapes)
            return 0;
        const list = Array.isArray(shapes) ? shapes : [shapes];
        if (!list.length)
            return 0;
        let added = 0;
        const newPrim = [];
        let pathDirty = false;
        for (const shape of list) {
            if (!shape || shape.id === undefined || shape.id === null)
                continue;
            const key = keyOf(shape.id);
            if (this._shapes.has(key)) {
                this.updateShape(shape);
                continue;
            }
            const rec = this._makeRecord(shape);
            if (!rec)
                continue;
            if (rec.category === "primitive")
                rec.kind = kindOfType(rec.type);
            this._shapes.set(key, rec);
            if (rec.category === "primitive")
                newPrim.push(rec);
            else {
                this._pathRecords.push(rec);
                pathDirty = true;
            }
            added++;
        }
        if (newPrim.length)
            this._appendPrimitives(newPrim);
        if (pathDirty)
            this._rebuildPaths();
        this._syncCounts();
        return added;
    }
    updateShape(shape) {
        if (this._destroyed || !shape || shape.id === undefined || shape.id === null)
            return false;
        const key = keyOf(shape.id);
        const rec = this._shapes.get(key);
        if (!rec)
            return this.addShape(shape);
        const type = shape.type;
        const category = isPathType(type) ? "path" : isPrimitiveType(type) ? "primitive" : null;
        if (!category)
            return false;
        if (category !== rec.category) {
            const hidden = rec.hidden;
            const wasPath = rec.category === "path";
            this._removeKey(key);
            if (wasPath)
                this._rebuildPaths();
            const ok = this.addShape(shape);
            if (ok && hidden)
                this.setHidden(shape.id, true);
            this._syncCounts();
            return ok;
        }
        if (category === "primitive") {
            const p = shapeToPrimitive(shape, { hidden: rec.hidden, defaultColor: this._defaultColor });
            if (!p)
                return false;
            rec.shape = shape;
            rec.type = type;
            rec.kind = p.kind;
            const slot = rec.slot;
            this._writePrimitive(slot, p.pos, p.color, p.kind, rec.hidden);
            this._primCirclesDirty = true;
            this._uploadPrimRange(slot, 1);
            this._syncCounts();
            return true;
        }
        const ex = extractPath(shape);
        if (!ex)
            return false;
        const rgba = colorToRgba(shape.color === undefined || shape.color === null ? this._defaultColor : shape.color, colorToRgba(this._defaultColor));
        rec.shape = shape;
        rec.type = type;
        rec.pts = ex.pts;
        rec.n = ex.n;
        rec.closed = ex.closed;
        rec.edgeCount = ex.edgeCount;
        rec.bbox = ex.bbox;
        rec.color = [rgba[0], rgba[1], rgba[2], rgba[3]];
        this._rebuildPaths();
        return true;
    }
    _removeKey(key) {
        const rec = this._shapes.get(key);
        if (!rec)
            return false;
        this._shapes.delete(key);
        if (rec.hidden) {
            this._hiddenCount--;
            if (rec.category === "primitive")
                this._hiddenPrimCount--;
        }
        if (rec.category === "primitive") {
            const slot = rec.slot;
            const last = this._primCount - 1;
            if (slot !== last) {
                this._primPos.copyWithin(slot * 4, last * 4, (last + 1) * 4);
                this._primAux.copyWithin(slot * 8, last * 8, (last + 1) * 8);
                this._primCircle.copyWithin(slot * 3, last * 3, (last + 1) * 3);
                const moved = this._slotToRecord[last];
                moved.slot = slot;
                this._slotToRecord[slot] = moved;
            }
            this._slotToRecord.pop();
            this._primCount--;
            this._primCirclesDirty = true;
            if (slot !== last)
                this._uploadPrimRange(slot, 1);
            return true;
        }
        const idx = this._pathRecords.indexOf(rec);
        if (idx >= 0)
            this._pathRecords.splice(idx, 1);
        return true;
    }
    removeShape(shapeOrId) {
        return this.removeShapes([shapeOrId]) > 0;
    }
    removeShapes(shapesOrIds) {
        if (this._destroyed || !shapesOrIds)
            return 0;
        const list = Array.isArray(shapesOrIds) ? shapesOrIds : [shapesOrIds];
        let removed = 0;
        let pathDirty = false;
        for (const item of list) {
            if (item === undefined || item === null)
                continue;
            const key = typeof item === "object" ? keyOf(item.id) : keyOf(item);
            const rec = this._shapes.get(key);
            if (!rec)
                continue;
            const wasPath = rec.category === "path";
            if (this._removeKey(key)) {
                removed++;
                if (wasPath)
                    pathDirty = true;
            }
        }
        if (pathDirty)
            this._rebuildPaths();
        this._syncCounts();
        return removed;
    }
    clear() {
        if (this._destroyed)
            return;
        this._shapes.clear();
        this._slotToRecord.length = 0;
        this._primCount = 0;
        this._primCap = 0;
        this._primPos = new Float32Array(0);
        this._primAux = new Uint8Array(0);
        this._primCircle = new Float32Array(0);
        this._primCirclesDirty = false;
        this._primAnchorBounds = null;
        this._pathRecords.length = 0;
        this._pathCap = 0;
        this._pathPos = new Float32Array(0);
        this._pathNext = new Float32Array(0);
        this._pathInfo = new Uint8Array(0);
        this._pathColor = new Uint8Array(0);
        this._pathInstCount = 0;
        this._pathEdgeInstTotal = 0;
        this._pathJoinInstTotal = 0;
        this._hiddenCount = 0;
        this._hiddenPrimCount = 0;
        this._hiddenPathInstTotal = 0;
        const st = this._stats;
        st.pathInstances = 0;
        st.visiblePathInstances = 0;
        st.visiblePathShapes = 0;
        st.pathVertices = 0;
        st.pathShapesDrawn = 0;
        st.culledPathInstances = 0;
        st.culledPrimitiveInstances = 0;
        st.visiblePrimitiveInstances = 0;
        st.hiddenPathInstances = 0;
        st.drawCalls = 0;
        st.primitiveInstances = 0;
        st.primitiveInstancesTotal = 0;
        st.lastRenderMs = 0;
        if (this._gl && !this._contextLost) {
            const gl = this._gl;
            for (const b of [this._primPosBuf, this._primAuxBuf, this._pathPosBuf, this._pathNextBuf, this._pathInfoBuf, this._pathColorBuf]) {
                gl.bindBuffer(gl.ARRAY_BUFFER, b);
                gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW);
            }
        }
        this._syncCounts();
    }
    /**
     * Hide/show a committed shape by id (Doodle calls this with the original id
     * while a temp copy is being edited).
     *   primitive: per-instance hidden flag (one 8-byte bufferSubData; VS collapses).
     *   path:      2-byte info flag for the shape's contiguous instance range
     *              (no rebuild; VS collapses every instance of the shape).
     */
    setHidden(id, hidden) {
        if (this._destroyed || id === undefined || id === null)
            return false;
        const key = keyOf(id);
        const rec = this._shapes.get(key);
        if (!rec)
            return false;
        const h = !!hidden;
        if (rec.hidden === h)
            return true;
        rec.hidden = h;
        this._hiddenCount += h ? 1 : -1;
        if (rec.category === "primitive") {
            this._hiddenPrimCount += h ? 1 : -1;
            const slot = rec.slot;
            this._primAux[slot * 8 + 1] = h ? 1 : 0;
            const gl = this._gl;
            if (!this._contextLost) {
                const a0 = slot * 8;
                gl.bindBuffer(gl.ARRAY_BUFFER, this._primAuxBuf);
                gl.bufferSubData(gl.ARRAY_BUFFER, a0, this._primAux.subarray(a0, a0 + 8));
                this._bufferUploads += 1;
                this._bytesUploaded += 8;
            }
        }
        else if (rec.instCount > 0) {
            this._hiddenPathInstTotal += h ? rec.instCount : -rec.instCount;
            const s0 = rec.instStart;
            const s1 = s0 + rec.instCount;
            for (let i = s0; i < s1; i++)
                this._pathInfo[i * 2 + 1] = h ? 1 : 0;
            const gl = this._gl;
            if (!this._contextLost) {
                gl.bindBuffer(gl.ARRAY_BUFFER, this._pathInfoBuf);
                gl.bufferSubData(gl.ARRAY_BUFFER, s0 * 2, this._pathInfo.subarray(s0 * 2, s1 * 2));
                this._bufferUploads += 1;
                this._bytesUploaded += (s1 - s0) * 2;
            }
        }
        this._syncCounts();
        return true;
    }
    setStrokeWidth(px) {
        const v = Number(px);
        if (!Number.isFinite(v) || v < 0)
            return false;
        this._strokeWidth = v;
        this._halfStroke = v / 2;
        this._primCirclesDirty = true;
        this._stats.strokeWidth = v;
        return true;
    }
    setPointRadius(px) {
        const v = Number(px);
        if (!Number.isFinite(v) || v < 0)
            return false;
        this._pointRadius = v;
        this._primCirclesDirty = true;
        this._stats.pointRadius = v;
        return true;
    }
    // -------------------------------------------------------------------------
    // CPU visibility statistics (bounding-circle mirrors; conservative)
    // -------------------------------------------------------------------------
    /**
     * Build CPU-only world bounding circles (cx, cy, R) per primitive and the
     * world AABB of their centres.  Never uploaded; rebuilt lazily when geometry
     * or stroke parameters change.  R includes the stroke reach (miter corners,
     * arrow head, round caps) and AA margin.
     */
    _rebuildPrimCircles() {
        const n = this._primCount;
        const pos = this._primPos;
        const aux = this._primAux;
        const out = this._primCircle;
        const hs = this._halfStroke;
        const miterReach = this._join === "miter" ? this._miterLimit * hs : 0;
        const arrowReach = Math.max(ARROW_HEAD_REACH + hs, miterReach) + AA_PAD;
        const pointR = this._pointRadius + AA_PAD;
        let aMinX = Infinity;
        let aMinY = Infinity;
        let aMaxX = -Infinity;
        let aMaxY = -Infinity;
        for (let i = 0, o = 0, ao = 0; i < n; i++, o += 4, ao += 8) {
            const kind = aux[ao];
            const x = pos[o];
            const y = pos[o + 1];
            const z = pos[o + 2];
            const w = pos[o + 3];
            let cx;
            let cy;
            let R;
            let ax;
            let ay;
            if (kind === 0) {
                cx = x + z * 0.5;
                cy = y + w * 0.5;
                R = Math.sqrt(z * z + w * w) * 0.5 + hs * Math.SQRT2 + AA_PAD;
                ax = x;
                ay = y;
            }
            else if (kind === 1) {
                cx = x;
                cy = y;
                R = Math.max(Math.abs(z), Math.abs(w)) + hs + AA_PAD;
                ax = x;
                ay = y;
            }
            else if (kind === 2) {
                cx = (x + z) * 0.5;
                cy = (y + w) * 0.5;
                const dx = z - x;
                const dy = w - y;
                R = Math.sqrt(dx * dx + dy * dy) * 0.5 + hs + AA_PAD;
                ax = cx;
                ay = cy;
            }
            else if (kind === 3) {
                cx = (x + z) * 0.5;
                cy = (y + w) * 0.5;
                const dx = z - x;
                const dy = w - y;
                R = Math.sqrt(dx * dx + dy * dy) * 0.5 + arrowReach;
                ax = cx;
                ay = cy;
            }
            else {
                cx = x;
                cy = y;
                R = pointR;
                ax = x;
                ay = y;
            }
            const q = i * 3;
            out[q] = cx;
            out[q + 1] = cy;
            out[q + 2] = R;
            if (ax < aMinX)
                aMinX = ax;
            if (ax > aMaxX)
                aMaxX = ax;
            if (ay < aMinY)
                aMinY = ay;
            if (ay > aMaxY)
                aMaxY = ay;
        }
        this._primAnchorBounds = n > 0 ? [aMinX, aMinY, aMaxX, aMaxY] : null;
        this._primCirclesDirty = false;
    }
    /**
     * Conservative count of non-hidden primitive instances that may intersect
     * the viewport (world bounding circle -> screen circle via the operator norm
     * of the camera's 2x2).  This is O(1) when every primitive centre is inside
     * the viewport, O(n) otherwise, and is only used for stats and for skipping
     * a layer whose count is 0.  The vertex shader still culls each instance
     * exactly with its own screen AABB; the GPU may draw slightly fewer instances
     * than `visiblePrimitiveInstances` (never more).
     */
    _countVisiblePrimitives(cam) {
        const n = this._primCount;
        if (n === 0)
            return 0;
        if (this._primCirclesDirty)
            this._rebuildPrimCircles();
        const W = this._cssW;
        const H = this._cssH;
        const vb = worldViewBounds(cam, W, H, 0);
        const cb = this._primAnchorBounds;
        // Fast path (axis-aligned view only, so the world view AABB is exact): if
        // every primitive's interior anchor is inside the viewport, every shape's
        // screen AABB intersects the viewport -> all non-hidden instances visible.
        if (vb &&
            cb &&
            Math.abs(cam.m01) < 1e-9 &&
            Math.abs(cam.m10) < 1e-9 &&
            cb[0] >= vb[0] &&
            cb[1] >= vb[1] &&
            cb[2] <= vb[2] &&
            cb[3] <= vb[3]) {
            return n - this._hiddenPrimCount;
        }
        const c = this._primCircle;
        const aux = this._primAux;
        const m00 = cam.m00;
        const m01 = cam.m01;
        const m10 = cam.m10;
        const m11 = cam.m11;
        const tx = cam.tx;
        const ty = cam.ty;
        // Largest singular value of the linear map = operator norm (world -> CSS).
        const a = m00 * m00 + m10 * m10;
        const b = m00 * m01 + m10 * m11;
        const d = m01 * m01 + m11 * m11;
        const tr = a + d;
        const sigma = Math.sqrt(Math.max(0, 0.5 * (tr + Math.sqrt(Math.max(0, (a - d) * (a - d) + 4 * b * b)))));
        let vis = 0;
        for (let i = 0, o = 0, ao = 0; i < n; i++, o += 3, ao += 8) {
            if (aux[ao + 1])
                continue;
            const sx = m00 * c[o] + m01 * c[o + 1] + tx;
            const sy = m10 * c[o] + m11 * c[o + 1] + ty;
            const rr = c[o + 2] * sigma;
            if (sx + rr >= 0 && sx - rr <= W && sy + rr >= 0 && sy - rr <= H)
                vis++;
        }
        return vis;
    }
    _viewBounds() {
        const reach = Math.max(this._halfStroke, this._join === "miter" ? this._miterLimit * this._halfStroke : 0) + 2;
        return worldViewBounds(this._cam, this._cssW, this._cssH, reach);
    }
    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------
    render() {
        const t0 = performance.now();
        const st = this._stats;
        st.drawCalls = 0;
        st.visiblePrimitiveInstances = 0;
        st.culledPrimitiveInstances = 0;
        st.pathInstances = 0;
        st.visiblePathInstances = 0;
        st.visiblePathShapes = 0;
        st.pathVertices = 0;
        st.pathShapesDrawn = 0;
        st.culledPathInstances = 0;
        st.hiddenPathInstances = 0;
        if (this._destroyed || this._contextLost) {
            st.lastRenderMs = round3(performance.now() - t0);
            return this.getStats();
        }
        const gl = this._gl;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (this._cssW <= 0 || this._cssH <= 0 || this._shapes.size === 0) {
            st.lastRenderMs = round3(performance.now() - t0);
            return this.getStats();
        }
        const cam = this._cam;
        if (cam.singular) {
            st.lastRenderMs = round3(performance.now() - t0);
            return this.getStats();
        }
        // Corner fillets are screen-constant; re-tessellate when zoom changed enough.
        if (this._pathRecords.length) {
            const cs = 0.5 * ((cam.sx || 0) + (cam.sy || 0));
            const prev = this._pathRoundScale || 0;
            if (!(prev > 0) || Math.abs(cs - prev) > prev * 0.15)
                this._rebuildPaths();
        }
        const hs = this._halfStroke;
        const joinMode = JOIN_MODE[this._join] ?? 0;
        const capRound = this._cap === "round" ? 1 : 0;
        let draws = 0;
        // ---- CPU visibility stats (mirror of the GPU cull tests) ----------------
        const nonHiddenPrim = this._primCount - this._hiddenPrimCount;
        const visiblePrim = nonHiddenPrim > 0 ? this._countVisiblePrimitives(cam) : 0;
        const culledPrim = nonHiddenPrim - visiblePrim;
        const viewBounds = this._viewBounds();
        let visPathInst = 0;
        let visPathShapes = 0;
        let culledPathInst = 0;
        let hiddenPathInst = 0;
        for (const rec of this._pathRecords) {
            if (!rec.instCount)
                continue;
            if (rec.hidden) {
                hiddenPathInst += rec.instCount;
                continue;
            }
            if (viewBounds === null || (rec.bbox && boundsIntersect(rec.bbox, viewBounds))) {
                visPathInst += rec.instCount;
                visPathShapes++;
            }
            else {
                culledPathInst += rec.instCount;
            }
        }
        // ---- path layer: ONE instanced draw (hidden + offscreen collapsed in VS) ----
        if (this._pathInstCount > 0 && visPathInst > 0) {
            gl.useProgram(this._path.prog);
            gl.uniform2f(this._path.u.uM0, cam.m00, cam.m01);
            gl.uniform2f(this._path.u.uM1, cam.m10, cam.m11);
            gl.uniform2f(this._path.u.uT, cam.tx, cam.ty);
            gl.uniform2f(this._path.u.uViewport, this._cssW, this._cssH);
            gl.uniform1f(this._path.u.uHalfStroke, hs);
            gl.uniform1f(this._path.u.uMiterLimit, this._miterLimit);
            gl.uniform1f(this._path.u.uJoinMode, joinMode);
            gl.uniform1f(this._path.u.uDpr, this._pixelRatio);
            gl.bindVertexArray(this._pathVao);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._pathInstCount);
            draws++;
        }
        // ---- primitive layer: ONE instanced draw (hidden + offscreen collapsed in VS) ----
        if (this._primCount > 0 && visiblePrim > 0) {
            gl.useProgram(this._prim.prog);
            gl.uniform2f(this._prim.u.uM0, cam.m00, cam.m01);
            gl.uniform2f(this._prim.u.uM1, cam.m10, cam.m11);
            gl.uniform2f(this._prim.u.uT, cam.tx, cam.ty);
            gl.uniform2f(this._prim.u.uViewport, this._cssW, this._cssH);
            gl.uniform1f(this._prim.u.uHalfStroke, hs);
            gl.uniform1f(this._prim.u.uPointRadius, this._pointRadius);
            gl.uniform1f(this._prim.u.uMiterLimit, this._miterLimit);
            gl.uniform1f(this._prim.u.uJoinMode, joinMode);
            gl.uniform1f(this._prim.u.uCapRound, capRound);
            gl.uniform1f(this._prim.u.uDpr, this._pixelRatio);
            gl.uniform2f(this._prim.u.uInv0, cam.i00, cam.i01);
            gl.uniform2f(this._prim.u.uInv1, cam.i10, cam.i11);
            const igx = 1 / Math.max(1e-12, Math.hypot(cam.i00, cam.i01));
            const igy = 1 / Math.max(1e-12, Math.hypot(cam.i10, cam.i11));
            gl.uniform2f(this._prim.u.uRectIG, igx, igy);
            gl.bindVertexArray(this._primVao);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._primCount);
            draws++;
        }
        gl.bindVertexArray(null);
        st.drawCalls = draws;
        st.visiblePrimitiveInstances = visiblePrim;
        st.culledPrimitiveInstances = culledPrim;
        st.pathInstances = visPathInst;
        st.visiblePathInstances = visPathInst;
        st.visiblePathShapes = visPathShapes;
        st.pathVertices = visPathInst * 4;
        st.pathShapesDrawn = visPathShapes;
        st.culledPathInstances = culledPathInst;
        st.hiddenPathInstances = hiddenPathInst;
        st.lastRenderMs = round3(performance.now() - t0);
        return this.getStats();
    }
    // -------------------------------------------------------------------------
    // Tear-down
    // -------------------------------------------------------------------------
    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        try {
            this.canvas.removeEventListener("webglcontextlost", this._onContextLost, false);
            this.canvas.removeEventListener("webglcontextrestored", this._onContextRestored, false);
        }
        catch { }
        const gl = this._gl;
        if (gl) {
            try {
                gl.deleteBuffer(this._primPosBuf);
                gl.deleteBuffer(this._primAuxBuf);
                gl.deleteBuffer(this._pathPosBuf);
                gl.deleteBuffer(this._pathNextBuf);
                gl.deleteBuffer(this._pathInfoBuf);
                gl.deleteBuffer(this._pathColorBuf);
                gl.deleteVertexArray(this._primVao);
                gl.deleteVertexArray(this._pathVao);
                gl.deleteProgram(this._prim.prog);
                gl.deleteProgram(this._path.prog);
            }
            catch { }
        }
        this._shapes.clear();
        this._pathRecords.length = 0;
        this._slotToRecord.length = 0;
        this._primCount = 0;
        this._pathInstCount = 0;
        this._pathEdgeInstTotal = 0;
        this._pathJoinInstTotal = 0;
        this._primCap = 0;
        this._pathCap = 0;
        this._primPos = new Float32Array(0);
        this._primAux = new Uint8Array(0);
        this._primCircle = new Float32Array(0);
        this._primCirclesDirty = false;
        this._primAnchorBounds = null;
        this._hiddenCount = 0;
        this._hiddenPrimCount = 0;
        this._hiddenPathInstTotal = 0;
        this._pathPos = new Float32Array(0);
        this._pathNext = new Float32Array(0);
        this._pathInfo = new Uint8Array(0);
        this._pathColor = new Uint8Array(0);
        this._syncCounts();
    }
}
function kindOfType(type) {
    switch (type) {
        case "rect":
            return 0;
        case "circle":
        case "ellipse":
            return 1;
        case "line":
            return 2;
        case "arrow_line":
            return 3;
        default:
            return 4;
    }
}

// Doodle — DPR-aware Canvas2D editing overlay.
//
// Draws ONLY the ephemeral edit state: tempShape (being created / edited),
// hoverShape, anchors, and the optional read-only point-cloud hover ring.
// Committed shapes are rendered by the WebGL shape layer; the Doodle facade
// hides the committed copy of the shape being edited (`setHidden`) so the
// overlay can draw it without double images.
//
// Styling is a port of v1 `doodle/render.js` (drawShapes/drawShape/drawAnchors)
// with screen-constant CSS-pixel widths.  v1 achieved the same by dividing
// every width by `doodle.scale` and letting the Pixi stage scale it back; here
// we set the Canvas2D transform to camera*dpr (world/image px -> device px) and
// divide widths by camera.scale, which is mathematically the same transform.
//
// Usage (as wired by doodle/doodle.js):
//   const overlay = new EditOverlay(canvas, { strokeWidth: 2, pointRadius: 6, anchorRadius: 5 })
//   overlay.resize(cssW, cssH, dpr)
//   overlay.render({ camera, tempShape, hoverShape, anchors, hoverAnchor,
//                    strokeWidth, pointRadius, anchorRadius, cloudHover, cssW, cssH })
//   overlay.destroy()
const DEFAULTS$1 = {
    strokeWidth: 2,
    pointRadius: 6,
    anchorRadius: 5,
    defaultColor: "#FF0000",
    brushColor: "#FF0000",
    zIndex: 3,
    container: null,
};
const TAU = Math.PI * 2;
function num(v, fallback) {
    return Number.isFinite(v) ? v : fallback;
}
function cssColor(color, alpha, fallback) {
    const [r, g, b, a] = colorToRgba(color, fallback);
    const aa = alpha == null ? a / 255 : alpha * (a / 255);
    return `rgba(${r},${g},${b},${aa})`;
}
function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
}
/** Pick the visible top of the shape in CSS pixels, after rotation and mirroring. */
function tagAnchorCss(shape, camera) {
    const pos = shape && shape.pos;
    if (!pos || typeof pos.length !== "number")
        return null;
    const t = shape.type;
    if (t === "circle" || t === "ellipse") {
        if (pos.length < (t === "circle" ? 3 : 4))
            return null;
        const rx = Math.abs(pos[2]);
        const ry = t === "circle" ? rx : Math.abs(pos[3]);
        // Screen y on the rim is center.y + u*cos(a) + v*sin(a).
        // Its minimum occurs at (cos(a), sin(a)) = -(u, v) / hypot(u, v).
        const u = camera.m10 * rx;
        const v = camera.m11 * ry;
        const radiusY = Math.hypot(u, v);
        if (radiusY === 0)
            return worldToCss(camera, pos[0], pos[1]);
        return worldToCss(camera, pos[0] - rx * (u / radiusY), pos[1] - ry * (v / radiusY));
    }
    if (t === "point") {
        if (pos.length < 2)
            return null;
        return worldToCss(camera, pos[0], pos[1]);
    }
    if (t === "line" || t === "arrow_line") {
        if (pos.length < 4)
            return null;
        return worldToCss(camera, (+pos[0] + +pos[2]) / 2, (+pos[1] + +pos[3]) / 2);
    }
    let vertices = pos;
    if (t === "rect") {
        if (pos.length < 4)
            return null;
        const x = Number(pos[0]);
        const y = Number(pos[1]);
        const x2 = x + Number(pos[2]);
        const y2 = y + Number(pos[3]);
        vertices = [x, y, x2, y, x2, y2, x, y2];
    }
    // Prefer the leftmost of equally high vertices, allowing for 180° rotation roundoff.
    const epsilon = 1e-6;
    let best = null;
    for (let i = 0; i + 1 < vertices.length; i += 2) {
        const p = worldToCss(camera, vertices[i], vertices[i + 1]);
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
            continue;
        if (!best || p.y < best.y - epsilon || (Math.abs(p.y - best.y) <= epsilon && p.x < best.x))
            best = p;
    }
    return best;
}
function tagInkColor(color) {
    const [r, g, b] = colorToRgba(color, [255, 92, 108, 255]);
    const mix = 0.62;
    const k = 1 - mix;
    return `rgb(${Math.round(r * k + 12 * mix)},${Math.round(g * k + 20 * mix)},${Math.round(b * k + 32 * mix)})`;
}
function cameraScale(camera) {
    if (!camera)
        return 0;
    const s = Math.hypot(camera.m00 || 0, camera.m10 || 0);
    if (s > 0)
        return s;
    return Number.isFinite(camera.scale) && camera.scale > 0 ? camera.scale : 0;
}
// v1 render.js generateArrowPath (uses geometric.lineAngle + pointRotate):
// reference point is 10 CSS px below the end; rotate around end by angle+120 /
// angle+60.  `scale` is CSS px per image px, so 10/scale is 10 CSS px in world.
function generateArrowPath(shape, scale) {
    const pos = shape.pos;
    const start = [pos[0], pos[1]];
    const end = [pos[2], pos[3]];
    const angle = (Math.atan2(end[1] - start[1], end[0] - start[0]) * 180) / Math.PI;
    const head = 10 / (scale || 1);
    const ref = [end[0], end[1] + head];
    const rotate = (point, deg, origin) => {
        const r = (deg * Math.PI) / 180;
        const px = point[0] - origin[0];
        const py = point[1] - origin[1];
        return [px * Math.cos(r) - py * Math.sin(r) + origin[0], px * Math.sin(r) + py * Math.cos(r) + origin[1]];
    };
    const a = rotate(ref, angle + 90 + 30, end);
    const b = rotate(ref, angle + 90 - 30, end);
    return [a[0], a[1], end[0], end[1], b[0], b[1]];
}
class EditOverlay {
    /**
     * @param {HTMLCanvasElement|object|null} canvasOrOptions
     *   canvas element to draw into, or an options object `{canvas?, container?, ...}`.
     * @param {object} [options] strokeWidth/pointRadius/anchorRadius/defaultColor/brushColor/zIndex/container
     */
    constructor(canvasOrOptions = null, options = {}) {
        let canvas = canvasOrOptions;
        if (!canvas || typeof canvas !== "object" || canvas.nodeType !== 1) {
            options = canvasOrOptions || options || {};
            canvas = options.canvas || null;
        }
        this.options = { ...DEFAULTS$1, ...options };
        this.ownsCanvas = false;
        if (!canvas) {
            canvas = document.createElement("canvas");
            this.ownsCanvas = true;
            canvas.setAttribute("aria-hidden", "true");
            Object.assign(canvas.style, {
                position: "absolute",
                left: "0",
                top: "0",
                pointerEvents: "none",
                zIndex: String(this.options.zIndex),
                display: "block",
            });
            if (this.options.container)
                this.options.container.appendChild(canvas);
        }
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d");
        // An overlay never receives pointer input (Doodle listens on the OSD container).
        try {
            if (canvas.style)
                canvas.style.pointerEvents = "none";
        }
        catch {
            /* ignore */
        }
        this.cssW = 0;
        this.cssH = 0;
        this._hadOverlay = false;
        this.dpr =
            typeof window !== "undefined" && window.devicePixelRatio ? Math.max(1, window.devicePixelRatio) : 1;
        this._destroyed = false;
        this.lastRender = null;
    }
    /** Resize the backing store: canvas.width = round(cssW*dpr), CSS size = cssW x cssH. */
    resize(cssW, cssH, dpr) {
        if (this._destroyed || !this.canvas)
            return this;
        const w = Math.max(1, Math.round(Number(cssW) || 0));
        const h = Math.max(1, Math.round(Number(cssH) || 0));
        const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : this.dpr || 1;
        this.cssW = w;
        this.cssH = h;
        this.dpr = ratio;
        const pw = Math.max(1, Math.round(w * ratio));
        const ph = Math.max(1, Math.round(h * ratio));
        if (this.canvas.width !== pw)
            this.canvas.width = pw;
        if (this.canvas.height !== ph)
            this.canvas.height = ph;
        // Doodle already sets these on every layer; kept for standalone use.
        try {
            this.canvas.style.width = `${w}px`;
            this.canvas.style.height = `${h}px`;
        }
        catch {
            /* ignore */
        }
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        return this;
    }
    setOptions(options = {}) {
        this.options = { ...this.options, ...options };
        return this;
    }
    clear() {
        if (this._destroyed || !this.ctx)
            return this;
        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.restore();
        this._hadOverlay = false;
        return this;
    }
    /** Clear the whole canvas (device space), also used if no camera is available. */
    _clear() {
        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.restore();
    }
    /**
     * Render temp / hover / anchors / cloud ring.
     * @returns {{temp:number,hover:number,anchors:number,cloud:number}|null}
     */
    render(args = {}) {
        if (this._destroyed || !this.ctx)
            return null;
        const ctx = this.ctx;
        const { camera, tempShape = null, hoverShape = null, anchors = null, hoverAnchor = null, strokeWidth, pointRadius, anchorRadius, cloudHover = null, cloudPoints = null, defaultColor, brushColor, strokeJoin, strokeCap, miterLimit, cssW, cssH, tagShapes = null, hiddenShapeId = null, } = args || {};
        // Standalone convenience: if the caller passes cssW/cssH without resize().
        if (Number.isFinite(cssW) &&
            Number.isFinite(cssH) &&
            cssW > 0 &&
            cssH > 0 &&
            (Math.round(cssW) !== this.cssW || Math.round(cssH) !== this.cssH)) {
            this.resize(cssW, cssH, this.dpr);
        }
        // Fast path: nothing to draw (no temp/hover/anchors/cloud ring) and the
        // overlay was already empty. Avoid clearing a full DPR2 2560x1600 2D canvas
        // on every pan/zoom frame — measurable on 100k-shape interaction budgets.
        const hasCloud = (cloudHover && Number.isFinite(cloudHover.x) && Number.isFinite(cloudHover.y)) ||
            (Array.isArray(cloudPoints) &&
                cloudPoints.some((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)));
        const hasTags = !!(tempShape && tempShape.tag) || (Array.isArray(tagShapes) && tagShapes.some((s) => s && s.tag));
        const hasOverlay = !!(tempShape || hoverShape || (Array.isArray(anchors) && anchors.length) || hasCloud || hasTags);
        if (!hasOverlay) {
            if (this._hadOverlay) {
                this._clear();
                this._hadOverlay = false;
            }
            this.lastRender = { temp: 0, hover: 0, anchors: 0, cloud: 0, tags: 0 };
            return this.lastRender;
        }
        this._hadOverlay = true;
        this._clear();
        const scale = cameraScale(camera);
        if (!camera || !(scale > 0)) {
            this.lastRender = { temp: 0, hover: 0, anchors: 0, cloud: 0, tags: 0 };
            return this.lastRender;
        }
        const sw = num(strokeWidth, this.options.strokeWidth ?? 2);
        const pr = num(pointRadius, this.options.pointRadius ?? 6);
        const ar = num(anchorRadius, this.options.anchorRadius ?? 5);
        const dflt = defaultColor || this.options.defaultColor || "#FF0000";
        const brush = brushColor || this.options.brushColor || "#FF0000";
        const dpr = this.dpr;
        const worldLine = 1 / scale; // CSS px -> world units
        ctx.save();
        // world(image px) -> CSS -> device px. Canvas2D matrix: (a,b,c,d,e,f)
        // maps (x,y) -> (a*x + c*y + e, b*x + d*y + f); camera uses m00,m01,m10,m11.
        ctx.setTransform(dpr * camera.m00, dpr * camera.m10, dpr * camera.m01, dpr * camera.m11, dpr * camera.tx, dpr * camera.ty);
        // v1/Pixi defaults: cap=butt, join=miter, miterLimit=10.  The facade can
        // pass the same style as ShapeRenderer so temp/hover previews match the
        // committed layer when the user switches to round caps/joins.
        const join = strokeJoin === "round" || strokeJoin === "bevel" ? strokeJoin : "miter";
        const cap = strokeCap === "round" ? "round" : "butt";
        ctx.lineJoin = join;
        ctx.lineCap = cap;
        ctx.miterLimit = Number.isFinite(Number(miterLimit)) ? Math.max(1, Number(miterLimit)) : 10;
        const temp = tempShape || null;
        const hover = hoverShape || null;
        const same = !!(temp && hover && temp.id === hover.id);
        let drewTemp = 0;
        let drewHover = 0;
        const paint = (shape, branch, isHover) => {
            if (!shape)
                return;
            paintShape(ctx, shape, {
                branch,
                isHover,
                same,
                sw,
                pr,
                ar,
                worldLine,
                dflt,
                brush,
                join,
            });
        };
        if (same) {
            paint(temp, "temp", true);
            drewTemp = 1;
        }
        else {
            if (temp) {
                paint(temp, "temp", !!(hover && hover.id === temp.id));
                drewTemp = 1;
            }
            if (hover) {
                paint(hover, "hover", true);
                drewHover = 1;
            }
        }
        ctx.restore();
        // ---- read-only cloud hover ring (screen space, crisp at any DPR) ----
        let cloudCount = 0;
        const rings = [];
        if (cloudHover && Number.isFinite(cloudHover.x) && Number.isFinite(cloudHover.y))
            rings.push(cloudHover);
        if (Array.isArray(cloudPoints)) {
            for (const p of cloudPoints)
                if (p && Number.isFinite(p.x) && Number.isFinite(p.y))
                    rings.push(p);
        }
        if (rings.length) {
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // CSS px
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            for (const ring of rings) {
                const css = ring.space === "css" || ring.screen === true;
                const cx = css ? ring.x : camera.m00 * ring.x + camera.m01 * ring.y + camera.tx;
                const cy = css ? ring.y : camera.m10 * ring.x + camera.m11 * ring.y + camera.ty;
                if (!Number.isFinite(cx) || !Number.isFinite(cy))
                    continue;
                const r = num(ring.radiusCss, cloudHover && ring === cloudHover ? 7 : 5.5);
                // dark halo
                ctx.beginPath();
                ctx.arc(cx, cy, r + 0.75, 0, TAU);
                ctx.lineWidth = 4.5;
                ctx.strokeStyle = "rgba(0,0,0,0.55)";
                ctx.stroke();
                // crisp white ring
                ctx.beginPath();
                ctx.arc(cx, cy, r, 0, TAU);
                ctx.lineWidth = 2.25;
                ctx.strokeStyle = "rgba(255,255,255,0.98)";
                ctx.stroke();
                cloudCount += 1;
            }
            ctx.restore();
        }
        // ---- shape tags (screen-space pill + colored pin + leader line) ----
        let tagCount = 0;
        if (hasTags) {
            const tagList = Array.isArray(tagShapes) ? tagShapes : [];
            const candidates = tagList.filter((s) => s && !(hiddenShapeId != null && s.id === hiddenShapeId));
            if (tempShape && tempShape.tag)
                candidates.push(tempShape);
            const seen = new Set();
            const viewW = this.cssW || cssW || 0;
            const viewH = this.cssH || cssH || 0;
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.font = '600 11.5px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
            for (const shape of candidates) {
                if (!shape)
                    continue;
                const text = shape.tag == null ? "" : String(shape.tag).trim();
                if (!text || seen.has(shape.id))
                    continue;
                seen.add(shape.id);
                const anchor = tagAnchorCss(shape, camera);
                if (!anchor)
                    continue;
                const isPoint = shape.type === "point";
                const sx = anchor.x;
                const sy = anchor.y - (isPoint ? pr : 0);
                if (!Number.isFinite(sx) || !Number.isFinite(sy))
                    continue;
                if (viewW > 0 && (sx < -180 || sx > viewW + 180 || sy < -90 || sy > viewH + 90))
                    continue;
                const color = shape.color || dflt;
                const dotColor = cssColor(color, 1, [255, 0, 0, 255]);
                const textW = ctx.measureText(text).width;
                const padL = 8;
                const padR = 9;
                const dotR = 3;
                const gap = 5;
                const pillH = 22;
                const pillW = padL + dotR * 2 + gap + textW + padR;
                let pillX = sx - pillW / 2;
                if (viewW > 0)
                    pillX = Math.max(4, Math.min(pillX, Math.max(4, viewW - 4 - pillW)));
                const pillY = sy - 10 - pillH;
                const stemX = viewW > 0 ? Math.max(pillX + 11, Math.min(sx, pillX + pillW - 11)) : sx;
                // leader line + anchor pin
                ctx.beginPath();
                ctx.moveTo(stemX, pillY + pillH - 1);
                ctx.lineTo(stemX, sy - 2);
                ctx.lineTo(sx, sy);
                ctx.lineWidth = 1.4;
                ctx.lineJoin = "round";
                ctx.strokeStyle = cssColor(color, 0.82, [255, 0, 0, 255]);
                ctx.stroke();
                // A point shape is its own marker; no extra pin dot for its tag.
                if (!isPoint) {
                    ctx.beginPath();
                    ctx.arc(sx, sy, 3.3, 0, TAU);
                    ctx.fillStyle = "rgba(255,255,255,0.96)";
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(sx, sy, 2.3, 0, TAU);
                    ctx.fillStyle = dotColor;
                    ctx.fill();
                }
                // pill
                ctx.save();
                ctx.shadowColor = "rgba(0,0,0,0.32)";
                ctx.shadowBlur = 9;
                ctx.shadowOffsetY = 2;
                roundRectPath(ctx, pillX, pillY, pillW, pillH, 7);
                ctx.fillStyle = "rgba(249,252,255,0.97)";
                ctx.fill();
                ctx.restore();
                roundRectPath(ctx, pillX, pillY, pillW, pillH, 7);
                ctx.lineWidth = 1.25;
                ctx.strokeStyle = cssColor(color, 0.9, [255, 0, 0, 255]);
                ctx.stroke();
                // bullet dot + label
                ctx.beginPath();
                ctx.arc(pillX + padL + dotR, pillY + pillH / 2, dotR, 0, TAU);
                ctx.fillStyle = dotColor;
                ctx.fill();
                ctx.fillStyle = tagInkColor(color);
                ctx.fillText(text, pillX + padL + dotR * 2 + gap, pillY + pillH / 2 + 0.6);
                tagCount += 1;
            }
            ctx.restore();
        }
        // ---- anchors: screen-space square handles (white fill + dark border);
        // drawn last so they stay visible above tags / pins ----
        let anchorCount = 0;
        const anchorList = Array.isArray(anchors) ? anchors : [];
        if (anchorList.length) {
            const side = 10;
            const half = side / 2;
            const handleRadius = 2;
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // CSS px: handles stay upright & constant
            for (const anchor of anchorList) {
                if (!anchor)
                    continue;
                const cx = camera.m00 * anchor.x + camera.m01 * anchor.y + camera.tx;
                const cy = camera.m10 * anchor.x + camera.m11 * anchor.y + camera.ty;
                if (!Number.isFinite(cx) || !Number.isFinite(cy))
                    continue;
                const x = cx - half;
                const y = cy - half;
                // soft shadow for readability over the map
                ctx.save();
                ctx.shadowColor = "rgba(0, 0, 0, 0.4)";
                ctx.shadowBlur = 4;
                ctx.shadowOffsetY = 1;
                roundRectPath(ctx, x, y, side, side, handleRadius);
                ctx.fillStyle = "rgba(255, 255, 255, 0.98)";
                ctx.fill();
                ctx.restore();
                roundRectPath(ctx, x, y, side, side, handleRadius);
                ctx.lineWidth = 1.75;
                ctx.strokeStyle = "rgba(8, 12, 18, 0.95)";
                ctx.stroke();
                anchorCount += 1;
            }
            ctx.restore();
        }
        this.lastRender = { temp: drewTemp, hover: drewHover, anchors: anchorCount, cloud: cloudCount, tags: tagCount };
        return this.lastRender;
    }
    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        try {
            if (this.ctx) {
                this.ctx.setTransform(1, 0, 0, 1, 0, 0);
                this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            }
        }
        catch {
            /* ignore */
        }
        try {
            if (this.canvas) {
                this.canvas.width = 1;
                this.canvas.height = 1;
                if (this.ownsCanvas && this.canvas.parentNode)
                    this.canvas.parentNode.removeChild(this.canvas);
            }
        }
        catch {
            /* ignore */
        }
        this.ctx = null;
        this.canvas = null;
        this.lastRender = null;
    }
}
// ---------------------------------------------------------------------------
// Shape drawing (v1 render.js drawShape + drawShapes styling)
// ---------------------------------------------------------------------------
/**
 * @param {CanvasRenderingContext2D} ctx  already in world->device transform
 * @param {object} shape
 * @param {{branch:"temp"|"hover", isHover:boolean, same:boolean, sw:number, pr:number,
 *          ar:number, worldLine:number, dflt:string, brush:string}} o
 */
function paintShape(ctx, shape, o) {
    const { branch, isHover, same, sw, pr, ar, worldLine, dflt, brush, join } = o;
    const color = shape.id ? shape.color || dflt : shape.color || brush;
    const strokeCss = cssColor(color, 1, [255, 0, 0, 255]);
    // Polygon + curved paths get a slightly rounded join (same as the committed layer).
    if (shape.type === "polygon" || shape.type === "path" || shape.type === "closed_path")
        ctx.lineJoin = "round";
    else if (join)
        ctx.lineJoin = join;
    if (shape.type === "point") {
        // v1: temp point -> white fill + color stroke (pointRadius+1 if hovered);
        //     hover point -> color fill (pointRadius+1) + color stroke.
        const rCss = pr + (isHover ? 1 : 0);
        const wCss = sw + 2;
        ctx.beginPath();
        ctx.arc(shape.pos[0], shape.pos[1], Math.max(0, rCss * worldLine), 0, TAU);
        ctx.lineWidth = wCss * worldLine;
        ctx.strokeStyle = strokeCss;
        ctx.stroke();
        if (branch === "hover") {
            ctx.fillStyle = strokeCss;
        }
        else {
            ctx.fillStyle = "rgba(255,255,255,1)";
        }
        ctx.fill();
        return;
    }
    // ---- generic path (world coordinates) ----
    const build = () => {
        ctx.beginPath();
        traceShape(ctx, shape, 1 / worldLine);
    };
    let widthCss = sw;
    let fillAlpha = 0;
    if (branch === "hover") {
        widthCss = sw + 1; // v1 largeStrokeWidth
        fillAlpha = 0;
    }
    else {
        widthCss = same ? sw + 1 : sw; // temp+hover same id -> large
        fillAlpha = shape.id ? 0.2 : 0; // edit existing -> 0.2; new drawing -> 0
    }
    build();
    ctx.lineWidth = Math.max(0.0001, widthCss * worldLine);
    ctx.strokeStyle = strokeCss;
    ctx.stroke();
    if (fillAlpha > 0) {
        ctx.fillStyle = cssColor(color, fillAlpha, [255, 0, 0, 255]);
        ctx.fill();
    }
    // v1 drawShape: an in-progress polygon (no id) also draws its closing anchor
    // at pos[0] (white fill, colored stroke of strokeWidth+2).  NB: v1's Pixi
    // path accumulation accidentally also gave the in-progress polygon this
    // anchor's white fill; 2.0 follows the task spec instead (new shape fill 0).
    if (shape.type === "polygon" && !shape.id) {
        ctx.beginPath();
        ctx.arc(shape.pos[0], shape.pos[1], Math.max(0, ar * worldLine), 0, TAU);
        ctx.lineWidth = Math.max(0.0001, (sw + 2) * worldLine);
        ctx.strokeStyle = strokeCss;
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,1)";
        ctx.fill();
    }
}
function tracePolyline(ctx, pos, close) {
    if (!pos || pos.length < 2)
        return;
    ctx.moveTo(pos[0], pos[1]);
    for (let i = 2; i + 1 < pos.length; i += 2)
        ctx.lineTo(pos[i], pos[i + 1]);
    if (close)
        ctx.closePath();
}
function traceShape(ctx, shape, scale) {
    const pos = shape.pos || [];
    switch (shape.type) {
        case "rect": {
            let x = +pos[0];
            let y = +pos[1];
            let w = +pos[2];
            let h = +pos[3];
            if (w < 0) {
                x += w;
                w = -w;
            }
            if (h < 0) {
                y += h;
                h = -h;
            }
            // Screen-constant slight corner rounding (matches the WebGL rect SDF).
            const rr = Math.min(2.5 / Math.max(scale, 1e-6), Math.min(w, h) / 2);
            if (rr > 0 && typeof ctx.roundRect === "function")
                ctx.roundRect(x, y, w, h, rr);
            else
                ctx.rect(x, y, w, h);
            break;
        }
        case "circle": {
            const r = Math.abs(pos[2]);
            ctx.moveTo(pos[0] + r, pos[1]);
            ctx.arc(pos[0], pos[1], r, 0, TAU);
            break;
        }
        case "ellipse": {
            const rx = Math.abs(pos[2]);
            const ry = Math.abs(pos[3]);
            ctx.ellipse(pos[0], pos[1], rx, ry, 0, 0, TAU);
            break;
        }
        case "polygon":
            // v1: graphics.poly(pos, !!shape.id) — only committed polygons are closed
            traceRoundedPolyline(ctx, pos, !!shape.id, scale);
            break;
        case "closed_path":
            // v1: graphics.poly(pos, !!shape.id)
            traceRoundedPolyline(ctx, pos, !!shape.id, scale);
            break;
        case "path":
            traceRoundedPolyline(ctx, pos, false, scale);
            break;
        case "line":
            tracePolyline(ctx, pos, false);
            break;
        case "arrow_line": {
            // v1: shaft poly(pos,false) + arrow head poly(generateArrowPath, false)
            tracePolyline(ctx, pos, false);
            tracePolyline(ctx, generateArrowPath(shape, scale), false);
            break;
        }
    }
}
function traceRoundedPolyline(ctx, pos, closed, scale) {
    const n = Math.floor((pos ? pos.length : 0) / 2);
    if (n >= 3) {
        const r = roundPathCorners(pos, n, closed, 2.5 / Math.max(scale, 1e-6));
        tracePolyline(ctx, r.pts, closed);
    }
    else {
        tracePolyline(ctx, pos, closed);
    }
}

// Doodle — editable annotations + read-only million-point cloud on OSD.
//
// Layers (bottom -> top):
//   OSD tiles
//   [pointCanvas]  read-only point cloud, WebGL2 instanced SDF + LOD
//   [shapeCanvas]  editable committed shapes, WebGL2 SDF / screen-space stroke
//   [overlayCanvas] Canvas2D editing overlay: temp/hover/anchors/cloud ring
//
// The public API stays close to v1 (createDoodle, addShape(s), removeShape(s),
// updateShape(s), selectShape, getShapes, setMode, ...), while the big
// read-only point set has its own bulk API: `setPointCloud(...)`.
const TOOLS = {
    move: "move",
    rect: "rect",
    polygon: "polygon",
    circle: "circle",
    ellipse: "ellipse",
    path: "path",
    closed_path: "closed_path",
    line: "line",
    arrow_line: "arrow_line",
    point: "point",
};
const DEFAULTS = {
    viewer: null,
    onLoad: null,
    onAdd: null,
    onRemove: null,
    onUpdate: null,
    onSelect: null,
    onCancelSelect: null,
    /** optional read-only point-cloud callbacks */
    onPointHover: null,
    onPointClick: null,
    onRender: null,
    /** cap the overlay backing-store DPR (3x laptops stay fast) */
    maxPixelRatio: 2,
    /** CSS diameter of read-only cloud points (4 was validated for 1M) */
    pointCloudPointSize: 4,
    /** LOD selection threshold in CSS px (coarse cell <= T); 13 validated */
    pointCloudLodThreshold: 13,
    /** point-cloud density radius on/off; count -> 4..8 CSS px */
    pointCloudDensity: true,
    pointCloudDensityK: 0.2,
    pointCloudDensityMax: 2,
    /** CSS hit radius for read-only cloud hover/click */
    pointCloudHitRadius: 10,
    /** false = render every point when zoomed in; true = LOD across zooms */
    pointCloudLod: true,
    /** optional progress callback for async point-cloud build / filter */
    onPointCloudProgress: null,
    /** use a module Worker for point-cloud build/filter when available */
    pointCloudUseWorker: true,
    /** chunk size for streaming positions/colors into the worker (bytes) */
    pointCloudWorkerChunkBytes: 1024 * 1024,
    /** how many filtered datasets to keep for instant filter switching */
    pointCloudFilterCacheSize: 3,
    /** adaptive interaction quality for very large editable shape sets */
    adaptiveShapeDpr: true,
    /** weighted shape work (shapes + pathEdges/4) above which DPR is adapted */
    adaptiveShapeDprMinShapes: 20000,
    /** shape-layer pixel ratio while panning/zooming a very large scene */
    adaptiveShapeDprValue: 1,
    /** idle time (ms) before the shape layer is re-rendered at full DPR */
    shapeSettleMs: 180,
};
class Doodle {
    tools = { ...TOOLS };
    conf = { ...DEFAULTS };
    // ----- public v1-compatible state -------------------------------------
    viewer = null;
    shapes = [];
    bounds = null;
    anchors = [];
    tempShape = null;
    hoverShape = null;
    hoverAnchor = null;
    hoverCloudPoint = null;
    mode = TOOLS.move;
    readonly = false;
    scale = 1;
    translate = { x: 0, y: 0 };
    strokeWidth = 2;
    strokeJoin = "miter";
    strokeCap = "butt";
    miterLimit = 10;
    defaultColor = "#FF0000";
    brushColor = "#FF0000";
    hitRadius = 5;
    anchorRadius = 5;
    pointRadius = 6;
    mouse = { x: 0, y: 0, dx: 0, dy: 0, isPressed: false };
    // ----- internals ------------------------------------------------------
    _shapeById = new Map();
    _tagShapes = [];
    _nextShapeId = 1;
    _hiddenId = null;
    _cloudHoverKey = -2;
    _cloudPress = null;
    _renderQueued = 0;
    _destroyed = false;
    _rendering = false;
    _renderAgain = false;
    _lastRender = null;
    _renderErrors = 0;
    shapeDpr = 1;
    _shapeDprMode = "full";
    _shapeSettleTimer = 0;
    _lastViewportCamKey = "";
    pointCloudBaseDataset = null;
    pointCloudDataset = null;
    pointCloudFilter = null;
    lastPointCloudProgress = null;
    _pointWorker = null;
    _pointWorkerBase = false;
    _pointLoadToken = 0;
    _pointFilterToken = 0;
    _filterCache = new Map();
    constructor(conf) {
        this.conf = { ...this.conf, ...conf };
        this.viewer = this.conf.viewer;
        if (!this.viewer)
            throw new Error("createDoodle: conf.viewer (OpenSeadragon viewer) is required");
        this.tools = { ...TOOLS };
        this.bounds = new RBush();
        this._shapeById = new Map();
        this._createCanvases();
        this._createRenderers();
        this._bindViewer();
        this._createMouseTracker();
        this.listenKeyboard();
        this._resize(true);
        this._applyView();
        this.renderNow("init");
        queueMicrotask(() => {
            if (!this._destroyed)
                this.conf.onLoad?.();
        });
    }
    // ======================================================================
    // setup
    // ======================================================================
    _createCanvases() {
        const host = this.viewer.canvas;
        const make = (name, z) => {
            const c = document.createElement("canvas");
            c.dataset.doodleLayer = name;
            c.setAttribute("aria-hidden", "true");
            Object.assign(c.style, {
                position: "absolute",
                left: "0",
                top: "0",
                pointerEvents: "none",
                zIndex: String(z),
                display: "block",
            });
            c.width = 1;
            c.height = 1;
            host.appendChild(c);
            return c;
        };
        // The read-only cloud sits below the editable annotation layer so that a
        // handful of editable shapes/points stay visible above 1M background points.
        this._pointCanvas = make("point-cloud", 1);
        this._shapeCanvas = make("shapes", 2);
        this._overlayCanvas = make("overlay", 3);
    }
    _createRenderers() {
        this.shapeRenderer = new ShapeRenderer(this._shapeCanvas, {
            strokeWidth: this.strokeWidth,
            pointRadius: this.pointRadius,
        });
        this.shapeRenderer.setStrokeStyle?.({
            join: this.strokeJoin,
            cap: this.strokeCap,
            miterLimit: this.miterLimit,
        });
        this.pointRenderer = new PointCloudRenderer(this._pointCanvas, {
            pointSize: this.conf.pointCloudPointSize,
            density: this.conf.pointCloudDensity,
            densityK: this.conf.pointCloudDensityK,
            densityMax: this.conf.pointCloudDensityMax,
            lodThresholdPx: this.conf.pointCloudLodThreshold,
            lod: this.conf.pointCloudLod,
        });
        this.overlay = new EditOverlay(this._overlayCanvas, {
            strokeWidth: this.strokeWidth,
            pointRadius: this.pointRadius,
            anchorRadius: this.anchorRadius,
        });
    }
    _bindViewer() {
        this._onViewport = () => {
            if (this._destroyed)
                return;
            this._syncSize();
            const cam = this._applyView();
            const camKey = cam
                ? `${cam.m00.toFixed(6)},${cam.m01.toFixed(6)},${cam.m10.toFixed(6)},${cam.m11.toFixed(6)},${cam.tx.toFixed(3)},${cam.ty.toFixed(3)}`
                : "";
            const camChanged = camKey !== this._lastViewportCamKey;
            this._lastViewportCamKey = camKey;
            // Interaction-time adaptive quality: huge editable scenes (e.g. 100k
            // shapes @ DPR2) temporarily render the shape layer at a lower pixel
            // ratio while the viewport is moving; after a short idle period the shape
            // layer is re-rendered at the full DPR for crispness.
            if (this._adaptiveShapeEnabled()) {
                // Only (re)enter interaction mode when the camera actually changed.
                // OSD can fire extra update-viewport events (tile decode etc.) with the
                // same camera; those must not restart the settle timer or flip a settled
                // full-DPR2 frame back to DPR1.
                if (camChanged || this._shapeDprMode === "interaction") {
                    const want = this._interactionShapeDpr();
                    if (this._shapeDprMode !== "interaction" || this.shapeDpr !== want) {
                        this._shapeDprMode = "interaction";
                        this._setShapeDpr(want);
                    }
                    if (camChanged || !this._shapeSettleTimer)
                        this._scheduleShapeSettle();
                }
            }
            else if (this._shapeDprMode === "interaction") {
                this._restoreShapeDpr();
            }
            // Render synchronously with OSD's update-viewport (same as the point POC)
            // so the overlay moves in the same frame as the tiles. Rendering is cheap
            // (<1ms for 1M LOD; a few ms at most for editable shapes).
            this.renderNow("viewport");
        };
        this._onViewerResize = () => {
            if (this._destroyed)
                return;
            if (this._renderQueued)
                cancelAnimationFrame(this._renderQueued);
            this._renderQueued = requestAnimationFrame(() => {
                this._renderQueued = 0;
                if (this._destroyed)
                    return;
                this._resize(true);
                if (this._adaptiveShapeEnabled() && this._shapeDprMode === "interaction")
                    this._scheduleShapeSettle();
                this.renderNow("resize");
            });
        };
        this.viewer.addHandler("update-viewport", this._onViewport);
        this.viewer.addHandler("resize", this._onViewerResize);
        this._onWindowResize = () => this._onViewerResize();
        window.addEventListener("resize", this._onWindowResize);
        if (typeof ResizeObserver !== "undefined") {
            this._resizeObserver = new ResizeObserver(() => {
                if (this._destroyed)
                    return;
                if (!this._renderQueued)
                    this._onViewerResize();
            });
            try {
                this._resizeObserver.observe(this.viewer.canvas);
            }
            catch {
                /* ignore */
            }
        }
    }
    _syncSize() {
        const { cssW, cssH } = getViewSize(this.viewer);
        const dpr = effectiveDpr(this.conf.maxPixelRatio);
        if (cssW !== this.cssW || cssH !== this.cssH || dpr !== this.dpr)
            this._resize(false);
    }
    _resize(force = false) {
        const { cssW, cssH } = getViewSize(this.viewer);
        const dpr = effectiveDpr(this.conf.maxPixelRatio);
        if (!cssW || !cssH)
            return;
        const changed = force || cssW !== this.cssW || cssH !== this.cssH || dpr !== this.dpr;
        this.cssW = cssW;
        this.cssH = cssH;
        this.dpr = dpr;
        const w = Math.max(1, Math.round(cssW * dpr));
        const h = Math.max(1, Math.round(cssH * dpr));
        for (const c of [this._pointCanvas, this._overlayCanvas]) {
            if (!c)
                continue;
            c.style.width = `${cssW}px`;
            c.style.height = `${cssH}px`;
            if (c.width !== w || c.height !== h) {
                c.width = w;
                c.height = h;
            }
        }
        let nextShapeDpr = dpr;
        if (this._shapeDprMode === "interaction" && this._adaptiveShapeEnabled()) {
            nextShapeDpr = this._interactionShapeDpr();
        }
        else {
            this._shapeDprMode = "full";
        }
        if (this._shapeCanvas) {
            this._shapeCanvas.style.width = `${cssW}px`;
            this._shapeCanvas.style.height = `${cssH}px`;
        }
        this._setShapeDpr(nextShapeDpr);
        this.pointRenderer?.resize(cssW, cssH, dpr);
        this.overlay?.resize(cssW, cssH, dpr);
        if (changed) {
            this._applyView();
            this._syncHidden(true);
        }
    }
    // ----- adaptive interaction quality ----------------------------------
    _adaptiveShapeEnabled() {
        if (this.conf.adaptiveShapeDpr === false)
            return false;
        if (!(this.dpr > 1))
            return false;
        const pathEdges = this._lastRender?.shapes?.pathInstancesTotal || 0;
        const work = this.shapes.length + pathEdges / 4;
        const min = Number(this.conf.adaptiveShapeDprMinShapes);
        return work >= (Number.isFinite(min) && min > 0 ? min : 20000);
    }
    _interactionShapeDpr() {
        const v = Number(this.conf.adaptiveShapeDprValue);
        return Math.max(1, Math.min(this.dpr || 1, Number.isFinite(v) && v > 0 ? v : 1));
    }
    /** Resize only the editable shape canvas/backing store (point/overlay stay full DPR). */
    _setShapeDpr(value) {
        const next = Math.max(1, Math.min(this.dpr || 1, Number(value) || 1));
        const cw = this.cssW || 1;
        const ch = this.cssH || 1;
        const w = Math.max(1, Math.round(cw * next));
        const h = Math.max(1, Math.round(ch * next));
        const c = this._shapeCanvas;
        const changed = this.shapeDpr !== next || (c && (c.width !== w || c.height !== h));
        this.shapeDpr = next;
        if (c) {
            c.style.width = `${cw}px`;
            c.style.height = `${ch}px`;
            if (c.width !== w)
                c.width = w;
            if (c.height !== h)
                c.height = h;
        }
        this.shapeRenderer?.resize(cw, ch, next);
        return changed;
    }
    _restoreShapeDpr() {
        if (this._shapeSettleTimer) {
            clearTimeout(this._shapeSettleTimer);
            this._shapeSettleTimer = 0;
        }
        this._pointLoadToken++;
        this._pointFilterToken++;
        this._filterCache.clear();
        try {
            this._pointWorker?.dispose?.();
        }
        catch {
            /* ignore */
        }
        this._pointWorker = null;
        const was = this._shapeDprMode;
        this._shapeDprMode = "full";
        const changed = this._setShapeDpr(this.dpr);
        return changed || was !== "full";
    }
    _scheduleShapeSettle() {
        if (this._shapeSettleTimer)
            clearTimeout(this._shapeSettleTimer);
        const ms = Math.max(30, Number(this.conf.shapeSettleMs) || 180);
        this._shapeSettleTimer = setTimeout(() => {
            this._shapeSettleTimer = 0;
            if (this._destroyed || this._shapeDprMode !== "interaction")
                return;
            this._shapeDprMode = "full";
            this._setShapeDpr(this.dpr);
            this._applyView();
            this.renderNow("shape-settle");
        }, ms);
    }
    _refreshAdaptiveForDataChange() {
        if (this._adaptiveShapeEnabled()) {
            if (this._shapeDprMode !== "interaction") {
                this._shapeDprMode = "interaction";
                this._setShapeDpr(this._interactionShapeDpr());
            }
            this._scheduleShapeSettle();
        }
        else if (this._shapeDprMode === "interaction") {
            this._restoreShapeDpr();
        }
    }
    /** Enable/disable adaptive interaction DPR for very large editable scenes. */
    setAdaptiveShapeDpr(enabled) {
        this.conf.adaptiveShapeDpr = !!enabled;
        this._refreshAdaptiveForDataChange();
        this.requestRender();
    }
    _applyView() {
        if (!this.viewer)
            return null;
        if (!this.cssW || !this.cssH)
            this._resize(false);
        const cam = cameraFromOsd(this.viewer, this.cssW || 1280, this.cssH || 800);
        this.camera = cam;
        this.scale = cam.scale;
        this.translate = { x: cam.tx, y: cam.ty };
        this.shapeRenderer?.setCamera(cam);
        this.pointRenderer?.setCamera(cam);
        return cam;
    }
    // ======================================================================
    // rendering
    // ======================================================================
    requestRender() {
        if (this._destroyed)
            return;
        if (this._renderQueued)
            return;
        this._renderQueued = requestAnimationFrame(() => {
            this._renderQueued = 0;
            if (this._destroyed)
                return;
            this._applyView();
            this.renderNow("state");
        });
    }
    renderNow(reason = "manual") {
        if (this._destroyed || this._rendering) {
            if (this._rendering)
                this._renderAgain = true;
            return;
        }
        this._rendering = true;
        try {
            this._syncHidden();
            const t0 = performance.now();
            const shapeStats = this.shapeRenderer.render();
            const pointStats = this.pointRenderer.render();
            if (this.overlay) {
                this.overlay.render({
                    camera: this.camera,
                    tempShape: this.tempShape,
                    hoverShape: this.hoverShape,
                    anchors: this.anchors,
                    hoverAnchor: this.hoverAnchor,
                    strokeWidth: this.strokeWidth,
                    pointRadius: this.pointRadius,
                    anchorRadius: this.anchorRadius,
                    strokeJoin: this.strokeJoin,
                    strokeCap: this.strokeCap,
                    miterLimit: this.miterLimit,
                    defaultColor: this.defaultColor,
                    brushColor: this.brushColor,
                    cloudHover: this.hoverCloudPoint,
                    tagShapes: this._tagShapes,
                    hiddenShapeId: this._hiddenId,
                    cssW: this.cssW,
                    cssH: this.cssH,
                });
            }
            const dt = performance.now() - t0;
            this._lastRender = {
                reason,
                at: performance.now(),
                cpuMs: dt,
                shapes: shapeStats,
                points: pointStats,
                dpr: this.dpr,
                shapeDpr: this.shapeDpr,
                adaptiveShapeDpr: this._shapeDprMode === "interaction",
                cssW: this.cssW,
                cssH: this.cssH,
                scale: this.scale,
                camera: this.camera,
            };
            this.conf.onRender?.(this._lastRender);
        }
        catch (err) {
            this._renderErrors++;
            if (this._renderErrors <= 3)
                console.error("[Doodle] render error", err);
        }
        finally {
            this._rendering = false;
            if (this._renderAgain) {
                this._renderAgain = false;
                this.requestRender();
            }
        }
    }
    /** Hidden the committed copy of the currently edited shape; overlay draws temp. */
    _syncHidden(force = false) {
        const id = this.tempShape && this.tempShape.id != null ? this.tempShape.id : null;
        if (!force && id === this._hiddenId)
            return;
        if (this._hiddenId != null)
            this.shapeRenderer?.setHidden(this._hiddenId, false);
        this._hiddenId = id;
        if (id != null)
            this.shapeRenderer?.setHidden(id, true);
    }
    _applyHiddenTo(id) {
        // After add/update of the edited shape, re-apply hidden state to the new
        // GPU record (the renderer may reset its flags on update).
        if (this._hiddenId != null && (id == null || id === this._hiddenId)) {
            this.shapeRenderer?.setHidden(this._hiddenId, true);
        }
    }
    // ======================================================================
    // editable shapes (small set) — v1-compatible API
    // ======================================================================
    _newId() {
        let id = this._nextShapeId++;
        while (this._shapeById.has(id))
            id = this._nextShapeId++;
        return id;
    }
    _noteId(id) {
        if (typeof id === "number" && Number.isFinite(id) && id >= this._nextShapeId) {
            this._nextShapeId = Math.floor(id) + 1;
        }
    }
    _prepareShape(raw) {
        const shape = cloneDeep(raw);
        if (shape.id == null)
            shape.id = this._newId();
        this._noteId(shape.id);
        if (!shape.color)
            shape.color = this.defaultColor;
        return shape;
    }
    addShapes(shapes) {
        if (!Array.isArray(shapes) || !shapes.length)
            return;
        const prepared = [];
        for (const raw of shapes) {
            if (!raw)
                continue;
            const shape = this._prepareShape(raw);
            if (this._shapeById.has(shape.id)) {
                // Add semantics stay predictable: duplicate ids are not allowed.
                shape.id = this._newId();
            }
            prepared.push(shape);
        }
        for (const shape of prepared) {
            this.shapes.push(shape);
            this._shapeById.set(shape.id, shape);
            this.bounds.insert(getBounds(shape, this));
            if (shape.tag != null && String(shape.tag).trim() !== "")
                this._tagShapes.push(shape);
        }
        this.shapeRenderer.addShapes(prepared);
        for (const shape of prepared)
            this._applyHiddenTo(shape.id);
        this._refreshAdaptiveForDataChange();
        this.requestRender();
    }
    addShape(shape) {
        this.addShapes([shape]);
    }
    removeShapes(shapes) {
        if (!Array.isArray(shapes) || !shapes.length)
            return;
        const ids = new Set();
        for (const s of shapes) {
            if (s == null)
                continue;
            ids.add(typeof s === "object" ? s.id : s);
        }
        if (!ids.size)
            return;
        const removed = [];
        for (const id of ids) {
            const old = this._shapeById.get(id);
            if (!old)
                continue;
            removed.push(old);
            this._shapeById.delete(id);
            this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id);
        }
        if (!removed.length)
            return;
        this.shapes = this.shapes.filter((s) => !ids.has(s.id));
        this._tagShapes = this._tagShapes.filter((s) => !ids.has(s.id));
        this.shapeRenderer.removeShapes(removed.map((s) => s.id));
        if (this.tempShape && ids.has(this.tempShape.id))
            this.tempShape = null;
        if (this.hoverShape && ids.has(this.hoverShape.id))
            this.hoverShape = null;
        if (this._hiddenId != null && ids.has(this._hiddenId))
            this._hiddenId = null;
        generateAnchors(this);
        this._syncHidden(true);
        this._refreshAdaptiveForDataChange();
        this.requestRender();
    }
    removeShape(shape) {
        this.removeShapes([shape]);
    }
    updateShapes(shapes) {
        if (!Array.isArray(shapes) || !shapes.length)
            return;
        for (const raw of shapes) {
            if (!raw)
                continue;
            const shape = cloneDeep(raw);
            if (shape.id == null) {
                shape.id = this._newId();
                this.addShapes([shape]);
                continue;
            }
            this._noteId(shape.id);
            if (!shape.color)
                shape.color = this.defaultColor;
            const idx = this.shapes.findIndex((s) => s.id === shape.id);
            if (idx < 0) {
                this.addShapes([shape]);
                continue;
            }
            const old = this.shapes[idx];
            this.shapes[idx] = shape;
            this._shapeById.set(shape.id, shape);
            this._tagShapes = this._tagShapes.filter((s) => s.id !== shape.id);
            if (shape.tag != null && String(shape.tag).trim() !== "")
                this._tagShapes.push(shape);
            this.bounds.remove(getBounds(old, this), (a, b) => a.id === b.id);
            this.bounds.insert(getBounds(shape, this));
            this.shapeRenderer.updateShape(shape);
            this._applyHiddenTo(shape.id);
            if (this.tempShape && this.tempShape.id === shape.id)
                generateAnchors(this);
        }
        this.requestRender();
    }
    updateShape(shape) {
        this.updateShapes([shape]);
    }
    getShapes() {
        return cloneDeep(this.shapes);
    }
    getShapeById(id) {
        const s = this._shapeById.get(id);
        return s ? cloneDeep(s) : null;
    }
    selectShape(shape) {
        if (!shape)
            return;
        this.tempShape = cloneDeep(shape);
        generateAnchors(this);
        this._syncHidden(true);
        this.requestRender();
    }
    cancelSelectShape() {
        const originalShape = this.tempShape
            ? this.shapes.find((item) => item.id === this.tempShape.id)
            : null;
        if (originalShape)
            this.correctionTempShapeBounds(originalShape);
        this.tempShape = null;
        this.anchors = [];
        this._syncHidden(true);
        this.requestRender();
    }
    clear() {
        // v1-compatible: clears editable shapes only. The read-only cloud is a
        // separate bulk data set; use clearPointCloud() or clearAll() for both.
        this.tempShape = null;
        this.hoverShape = null;
        this.hoverAnchor = null;
        this.anchors = [];
        this.shapes = [];
        this._tagShapes = [];
        this._shapeById.clear();
        this.bounds.clear();
        this._hiddenId = null;
        this.shapeRenderer?.clear();
        this._updateCloudHover(true);
        this._refreshAdaptiveForDataChange();
        this.requestRender();
    }
    clearAll() {
        this.clear();
        this.clearPointCloud();
    }
    clearShapes() {
        this.tempShape = null;
        this.hoverShape = null;
        this.hoverAnchor = null;
        this.anchors = [];
        this.shapes = [];
        this._tagShapes = [];
        this._shapeById.clear();
        this.bounds.clear();
        this._hiddenId = null;
        this.shapeRenderer?.clear();
        this._refreshAdaptiveForDataChange();
        this.requestRender();
    }
    // ======================================================================
    // read-only point cloud (bulk API)
    // ======================================================================
    _pointBuildOpts(options = {}) {
        const { onProgress, signal, buildOptions, worker, workerFactory, ...rest } = options || {};
        const { width, height } = getImageSize(this.viewer);
        return {
            width,
            height,
            ...(this.conf.pointCloudBuildOptions || {}),
            ...(buildOptions || {}),
            ...rest,
        };
    }
    _pointProgressReporter(kind, token, userCb) {
        return (ev) => {
            if (!ev)
                return;
            if (kind === "build" && token !== this._pointLoadToken)
                return;
            if (kind === "filter" && token !== this._pointFilterToken)
                return;
            const e = { kind, ...ev };
            this.lastPointCloudProgress = e;
            try {
                userCb?.(e);
            }
            catch (err) {
                console.warn("[Doodle] onProgress callback threw", err);
            }
            try {
                this.conf.onPointCloudProgress?.(e);
            }
            catch (err) {
                console.warn("[Doodle] onPointCloudProgress callback threw", err);
            }
        };
    }
    _getPointWorker() {
        if (this.conf.pointCloudUseWorker === false)
            return null;
        if (this._pointWorker)
            return this._pointWorker;
        if (typeof Worker === "undefined")
            return null;
        try {
            const Ctor = this.conf.pointCloudWorkerClient || PointCloudWorkerClient;
            this._pointWorker = new Ctor({
                workerFactory: this.conf.pointCloudWorkerFactory,
                chunkBytes: this.conf.pointCloudWorkerChunkBytes,
            });
            return this._pointWorker;
        }
        catch (err) {
            console.warn("[Doodle] point-cloud Worker unavailable; using main-thread build", err);
            this._pointWorker = null;
            return null;
        }
    }
    _clearPointWorkerBase() {
        try {
            const p = this._pointWorker?.clear?.();
            if (p && typeof p.catch === "function")
                p.catch(() => { });
        }
        catch {
            /* ignore */
        }
    }
    _applyPointDataset(dataset, meta = {}) {
        const upload = this.pointRenderer.setDataset(dataset);
        const uploadMs = typeof upload === "number" ? upload : upload?.uploadMs ?? null;
        this.pointCloudDataset = dataset;
        const hadHover = this.hoverCloudPoint != null;
        this._cloudHoverKey = -2;
        this.hoverCloudPoint = null;
        if (hadHover) {
            try {
                this.conf.onPointHover?.(null);
            }
            catch {
                /* ignore */
            }
        }
        const total = meta.total ?? this.pointCloudBaseDataset?.n ?? dataset?.n ?? 0;
        this._pointCloudInfo = {
            count: dataset?.n ?? dataset?.count ?? 0,
            total,
            baseCount: this.pointCloudBaseDataset?.n ?? 0,
            buildMs: meta.buildMs ?? null,
            uploadMs,
            bounds: dataset?.bounds ?? null,
            pointSize: this.conf.pointCloudPointSize,
            worker: !!meta.worker,
            filter: this.pointCloudFilter
                ? { categories: this.pointCloudFilter.categories.slice(), count: this.pointCloudFilter.count }
                : null,
        };
        this.requestRender();
        return this._pointCloudInfo;
    }
    /** Synchronous point-cloud build (small data). Blocks the main thread ~0.3s for 1M. */
    setPointCloud(input, options = {}) {
        if (input == null) {
            this.clearPointCloud();
            return;
        }
        const token = ++this._pointLoadToken;
        this._pointFilterToken++;
        const progress = this._pointProgressReporter("build", token, options.onProgress);
        const buildOpts = this._pointBuildOpts(options);
        buildOpts.onProgress = progress;
        progress({ phase: "prepare", fraction: 0 });
        const t0 = performance.now();
        const dataset = buildPointCloud(input, buildOpts);
        const buildMs = performance.now() - t0;
        if (token !== this._pointLoadToken)
            return null;
        this._pointWorkerBase = false;
        this._clearPointWorkerBase();
        this.pointCloudBaseDataset = dataset;
        this.pointCloudFilter = null;
        this._filterCache.clear();
        const info = this._applyPointDataset(dataset, { buildMs, worker: false, total: dataset?.n ?? 0 });
        progress({ phase: "done", fraction: 1 });
        return info;
    }
    /**
     * Async point-cloud build via module Worker + chunked input transfer. Keeps
     * the main thread responsive (~300ms build happens off-thread) and reports
     * progress 0..1. Falls back to the synchronous build when Worker is disabled.
     */
    async setPointCloudAsync(input, options = {}) {
        if (input == null) {
            this.clearPointCloud();
            return;
        }
        const token = ++this._pointLoadToken;
        this._pointFilterToken++;
        const progress = this._pointProgressReporter("build", token, options.onProgress);
        const buildOpts = this._pointBuildOpts(options);
        progress({ phase: "prepare", fraction: 0 });
        const t0 = performance.now();
        let dataset = null;
        let workerUsed = false;
        const client = this._getPointWorker();
        const workerAvailable = !!client && (typeof client._usableWorker !== "function" || client._usableWorker());
        if (workerAvailable) {
            try {
                dataset = await client.build(input, buildOpts, { onProgress: progress, signal: options.signal });
                workerUsed = true;
            }
            catch (err) {
                if (token !== this._pointLoadToken)
                    return null;
                console.warn("[Doodle] Worker point-cloud build failed; falling back to main thread", err);
                dataset = null;
            }
        }
        if (!dataset) {
            if (token !== this._pointLoadToken)
                return null;
            progress({ phase: "build", fraction: 0.12 });
            buildOpts.onProgress = (ev) => {
                const f = Number(ev?.fraction);
                progress({ ...(ev || {}), fraction: 0.12 + 0.88 * (Number.isFinite(f) ? Math.max(0, Math.min(1, f)) : 0) });
            };
            dataset = buildPointCloud(input, buildOpts);
        }
        if (token !== this._pointLoadToken)
            return null;
        const buildMs = performance.now() - t0;
        this._pointWorkerBase = workerUsed;
        if (!workerUsed)
            this._clearPointWorkerBase();
        this.pointCloudBaseDataset = dataset;
        this.pointCloudFilter = null;
        this._filterCache.clear();
        const info = this._applyPointDataset(dataset, { buildMs, worker: workerUsed, total: dataset?.n ?? 0 });
        progress({ phase: "done", fraction: 1 });
        return info;
    }
    /** Alias with a more explicit name (synchronous). */
    loadPointCloud(input, options = {}) {
        return this.setPointCloud(input, options);
    }
    loadPointCloudAsync(input, options = {}) {
        return this.setPointCloudAsync(input, options);
    }
    clearPointCloud() {
        this._pointLoadToken++;
        this._pointFilterToken++;
        this._filterCache.clear();
        this._pointWorkerBase = false;
        this.pointCloudBaseDataset = null;
        this.pointCloudDataset = null;
        this.pointCloudFilter = null;
        this._clearPointWorkerBase();
        this.pointRenderer?.clear();
        this._pointCloudInfo = null;
        this.hoverCloudPoint = null;
        this._cloudHoverKey = -2;
        this.lastPointCloudProgress = null;
        this.requestRender();
    }
    getPointCloudInfo() {
        return {
            ...(this._pointCloudInfo || null),
            baseCount: this.pointCloudBaseDataset?.n ?? 0,
            filter: this.getPointCloudFilter(),
            state: this.pointRenderer?.getState?.() ?? null,
        };
    }
    /** Palette bins of the base tree: [{index, color, hex, count, key, other?}]; index maps to exact.cats. */
    getPointCloudCategories() {
        const ds = this.pointCloudBaseDataset || this.pointCloudDataset;
        if (!ds)
            return [];
        try {
            return getPointCloudCategories(ds);
        }
        catch {
            return [];
        }
    }
    getPointCloudFilter() {
        if (!this.pointCloudFilter)
            return null;
        return {
            categories: this.pointCloudFilter.categories.slice(),
            count: this.pointCloudFilter.count,
            total: this.pointCloudBaseDataset?.n ?? this.pointCloudFilter.count,
        };
    }
    _resolvePointCategories(raw) {
        const all = this.getPointCloudCategories();
        if (!all.length)
            return [];
        if (raw == null)
            return null;
        const arr = typeof raw === "number" || typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : raw && Array.isArray(raw.categories) ? raw.categories : null;
        if (arr == null)
            return null;
        if (arr.length === 0)
            return [];
        const byIndex = new Set(all.map((c) => c.index));
        const byHex = new Map();
        for (const c of all) {
            if (c.hex)
                byHex.set(String(c.hex).toLowerCase(), c.index);
            if (c.color && typeof c.color === "string")
                byHex.set(c.color.toLowerCase(), c.index);
        }
        const out = new Set();
        for (const v of arr) {
            if (typeof v === "number" && byIndex.has(v))
                out.add(v);
            else if (typeof v === "string") {
                const i = byHex.get(v.toLowerCase());
                if (i != null)
                    out.add(i);
            }
            else if (v && typeof v === "object") {
                if (typeof v.index === "number" && byIndex.has(v.index))
                    out.add(v.index);
                else if (v.hex != null) {
                    const i = byHex.get(String(v.hex).toLowerCase());
                    if (i != null)
                        out.add(i);
                }
            }
        }
        if (out.size >= all.length)
            return null;
        return [...out].sort((a, b) => a - b);
    }
    /**
     * Filter the visible point cloud to a category subset (palette bin indices or
     * hex strings; null = all, [] = none). Builds the filtered LOD dataset in the
     * Worker when available (chunked/async) and caches recent selections.
     * Resolves to the active point-cloud info.
     */
    async setPointCloudFilter(filter = null, options = {}) {
        const base = this.pointCloudBaseDataset;
        if (!base)
            return null;
        const rawCats = filter == null ? null : Array.isArray(filter) ? filter : (filter.categories ?? null);
        const selected = this._resolvePointCategories(rawCats);
        const token = ++this._pointFilterToken;
        const progress = this._pointProgressReporter("filter", token, options.onProgress);
        const all = selected === null;
        if (all) {
            if (!this.pointCloudFilter && this.pointCloudDataset === base)
                return this.getPointCloudInfo();
            this.pointCloudFilter = null;
            progress({ phase: "filter-prepare", fraction: 0 });
            const info = this._applyPointDataset(base, {
                buildMs: this._pointCloudInfo?.buildMs ?? null,
                worker: this._pointWorkerBase,
                total: base.n,
            });
            progress({ phase: "done", fraction: 1 });
            return info;
        }
        const cats = selected.slice().sort((a, b) => a - b);
        const key = cats.length ? cats.join(",") : "empty";
        if (this.pointCloudFilter && this.pointCloudFilter.key === key && this.pointCloudDataset)
            return this.getPointCloudInfo();
        if (this._filterCache.has(key)) {
            const cached = this._filterCache.get(key);
            progress({ phase: "filter-prepare", fraction: 0 });
            this.pointCloudFilter = { key, categories: cats, count: cached.n };
            const info = this._applyPointDataset(cached, { worker: this._pointWorkerBase, total: base.n });
            progress({ phase: "done", fraction: 1 });
            return info;
        }
        progress({ phase: "filter-prepare", fraction: 0 });
        const t0 = performance.now();
        let dataset = null;
        let workerUsed = false;
        const client = this._pointWorkerBase ? this._pointWorker : null;
        const workerAvailable = !!client && (typeof client._usableWorker !== "function" || client._usableWorker());
        if (workerAvailable) {
            try {
                dataset = await client.filter({ categories: cats }, { onProgress: progress, signal: options.signal });
                workerUsed = true;
            }
            catch (err) {
                if (token !== this._pointFilterToken)
                    return null;
                console.warn("[Doodle] Worker point-cloud filter failed; falling back to main thread", err);
                dataset = null;
            }
        }
        if (!dataset) {
            if (token !== this._pointFilterToken)
                return null;
            dataset = filterPointCloud(base, cats, { onProgress: progress });
            workerUsed = false;
        }
        if (token !== this._pointFilterToken)
            return null;
        const buildMs = performance.now() - t0;
        this._filterCache.set(key, dataset);
        const maxCache = Math.max(1, Math.floor(Number(this.conf.pointCloudFilterCacheSize) || 3));
        while (this._filterCache.size > maxCache) {
            const first = this._filterCache.keys().next().value;
            if (first === key)
                break;
            this._filterCache.delete(first);
        }
        this.pointCloudFilter = { key, categories: cats, count: dataset.n };
        const info = this._applyPointDataset(dataset, { buildMs, worker: workerUsed, total: base.n });
        progress({ phase: "done", fraction: 1 });
        return info;
    }
    clearPointCloudFilter() {
        return this.setPointCloudFilter(null);
    }
    /**
     * Exact-layer attribute query on the base point cloud (or the currently
     * filtered/visible dataset when `visibleOnly: true`). See point-cloud.js
     * queryPointCloud for the full result shape: {count (page), total (matches),
     * points, categories, tookMs,...}. `where(pointInfo)` can test arbitrary
     * properties (x, y, r/g/b/a, category, sourceIndex,...).
     */
    queryPointCloud(query = {}) {
        const { visibleOnly = false, ...rest } = query || {};
        const ds = visibleOnly ? this.pointCloudDataset : this.pointCloudBaseDataset || this.pointCloudDataset;
        if (!ds)
            return null;
        if (rest.categories !== undefined)
            rest.categories = this._resolvePointCategories(rest.categories);
        return queryPointCloud(ds, rest);
    }
    setPointCloudMode(mode) {
        this.pointRenderer?.setMode?.(mode);
        this.requestRender();
    }
    setPointCloudPointSize(px) {
        this.conf.pointCloudPointSize = px;
        this.pointRenderer?.setPointSize?.(px);
        this.requestRender();
    }
    setPointCloudDensity(enabled) {
        this.conf.pointCloudDensity = !!enabled;
        this.pointRenderer?.setDensity?.(!!enabled);
        this.requestRender();
    }
    setPointCloudLodThreshold(px) {
        this.conf.pointCloudLodThreshold = px;
        this.pointRenderer?.setLodThreshold?.(px);
        this.requestRender();
    }
    /** CSS-pixel hit test against the read-only cloud. Returns point info or null. */
    pickPointCloud(cssX, cssY, hitRadiusCss = this.conf.pointCloudHitRadius) {
        if (!this.pointCloudDataset || !this.pointRenderer)
            return null;
        const hit = this.pointRenderer.pick?.(cssX, cssY, hitRadiusCss);
        return hit || null;
    }
    _updateCloudHover(force = false) {
        let hit = null;
        if (this.pointCloudDataset &&
            this.mode === this.tools.move &&
            !this.mouse.isPressed &&
            !this.hoverShape &&
            !this.tempShape) {
            hit = this.pickPointCloud(this.mouse.x, this.mouse.y, this.conf.pointCloudHitRadius);
        }
        const key = hit ? hit.index : -1;
        if (!force && key === this._cloudHoverKey)
            return;
        this._cloudHoverKey = key;
        this.hoverCloudPoint = hit;
        this.conf.onPointHover?.(hit || null);
    }
    // ======================================================================
    // mouse / keyboard
    // ======================================================================
    _eventCss(e) {
        if (e && e.position && Number.isFinite(e.position.x))
            return { x: e.position.x, y: e.position.y };
        return { x: e?.offsetX ?? 0, y: e?.offsetY ?? 0 };
    }
    moveHandler = (e) => {
        if (this._destroyed)
            return;
        const cam = this._applyView();
        const { x, y } = this._eventCss(e);
        const w = cssToWorld$1(cam, x, y);
        this.mouse.x = x;
        this.mouse.y = y;
        this.mouse.dx = w.x;
        this.mouse.dy = w.y;
        handleMouseMove(this);
        this.hoverShape = getHoverShape(this) || null;
        this.hoverAnchor = getHoverAnchor(this) || null;
        generateAnchors(this);
        this._updateCloudHover();
        this._syncHidden();
        this.updateCursor();
        this.requestRender();
    };
    pressHandler = () => {
        if (this._destroyed)
            return;
        this._applyView();
        this.mouse.isPressed = true;
        this._cloudPress = null;
        if (this.mode === this.tools.move && !this.hoverShape) {
            const hit = this.pickPointCloud(this.mouse.x, this.mouse.y, this.conf.pointCloudHitRadius);
            if (hit) {
                this._cloudPress = {
                    index: hit.index,
                    x: this.mouse.x,
                    y: this.mouse.y,
                    world: hit,
                };
            }
        }
        handleMouseDown(this);
        generateAnchors(this);
        this._syncHidden();
        this.updateCursor();
        this.requestRender();
    };
    releaseHandler = () => {
        if (this._destroyed)
            return;
        this._applyView();
        this.mouse.isPressed = false;
        const press = this._cloudPress;
        this._cloudPress = null;
        handleMouseUp(this);
        this.hoverShape = getHoverShape(this) || null;
        this.hoverAnchor = getHoverAnchor(this) || null;
        generateAnchors(this);
        this._updateCloudHover(true);
        this._syncHidden();
        this.updateCursor();
        if (press && this.hoverCloudPoint) {
            const moved = Math.hypot(this.mouse.x - press.x, this.mouse.y - press.y);
            if (moved <= 5 && this.hoverCloudPoint.index === press.index) {
                this.conf.onPointClick?.(this.hoverCloudPoint);
            }
        }
        this.requestRender();
    };
    onMouseLeave = () => {
        if (this._destroyed)
            return;
        if (this.mouse.isPressed)
            return;
        this.hoverShape = null;
        this.hoverAnchor = null;
        this._updateCloudHover(true);
        this.updateCursor();
        this.requestRender();
    };
    _createMouseTracker() {
        this.viewer.canvas.addEventListener("mousemove", this.moveHandler);
        this.viewer.canvas.addEventListener("mouseleave", this.onMouseLeave);
        this.viewer.addHandler("canvas-drag", this.moveHandler);
        this.viewer.addHandler("canvas-press", this.pressHandler);
        this.viewer.addHandler("canvas-release", this.releaseHandler);
    }
    _removeMouseTracker() {
        try {
            this.viewer.canvas.removeEventListener("mousemove", this.moveHandler);
            this.viewer.canvas.removeEventListener("mouseleave", this.onMouseLeave);
            this.viewer.removeHandler("canvas-drag", this.moveHandler);
            this.viewer.removeHandler("canvas-press", this.pressHandler);
            this.viewer.removeHandler("canvas-release", this.releaseHandler);
        }
        catch {
            /* ignore */
        }
    }
    listenKeyboard() {
        this._keyHandler = (e) => {
            const tag = e?.target?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e?.target?.isContentEditable)
                return;
            if (e.key === "Delete" || e.code === "Delete") {
                if (this.tempShape && this.tempShape.id != null) {
                    this.conf.onRemove?.(cloneDeep(this.tempShape));
                }
            }
        };
        window.addEventListener("keydown", this._keyHandler);
    }
    // ======================================================================
    // misc v1-compatible methods
    // ======================================================================
    setMode(mode) {
        this.mode = mode;
        this.setPan(mode === this.tools.move);
        this.cancelSelectShape();
        this.hoverShape = null;
        this.hoverAnchor = null;
        this._updateCloudHover(true);
        this.updateCursor();
        this.requestRender();
    }
    setPan(pan) {
        this.viewer.panHorizontal = pan;
        this.viewer.panVertical = pan;
    }
    setDefaultColor(color) {
        this.defaultColor = color;
    }
    setBrushColor(color) {
        this.brushColor = color;
    }
    setReadOnly(readonly) {
        this.readonly = readonly;
        if (this.readonly)
            this.cancelSelectShape();
        this.hoverShape = null;
        this.hoverAnchor = null;
        this.updateCursor();
        this.requestRender();
    }
    setStrokeWidth(px) {
        this.strokeWidth = px;
        this.shapeRenderer?.setStrokeWidth?.(px);
        this.requestRender();
    }
    /**
     * Committed/path stroke style. Default {join:'miter', cap:'butt'} matches
     * v1/Pixi. `join` may be 'miter' | 'bevel' | 'round'; `cap` 'butt' | 'round'.
     * Temp/hover previews in the Canvas2D overlay follow the same style.
     */
    setStrokeStyle(style = {}) {
        const join = style.join === "round" || style.join === "bevel" ? style.join : style.join === "miter" ? "miter" : this.strokeJoin;
        const cap = style.cap === "round" ? "round" : style.cap === "butt" ? "butt" : this.strokeCap;
        const limitRaw = Number(style.miterLimit);
        this.strokeJoin = join;
        this.strokeCap = cap;
        this.miterLimit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : this.miterLimit;
        this.shapeRenderer?.setStrokeStyle?.({ join, cap, miterLimit: this.miterLimit });
        this.requestRender();
    }
    getStrokeStyle() {
        return { join: this.strokeJoin, cap: this.strokeCap, miterLimit: this.miterLimit };
    }
    setPointRadius(px) {
        this.pointRadius = px;
        this.shapeRenderer?.setPointRadius?.(px);
        this.requestRender();
    }
    getScale() {
        if (this.camera?.scale)
            return this.camera.scale;
        const viewer = this.viewer;
        const containerWidth = viewer.viewport.getContainerSize().x;
        const zoom = viewer.viewport.getZoom(true);
        return (zoom * containerWidth) / viewer.world.getContentFactor();
    }
    getHomeScale() {
        const viewer = this.viewer;
        const cw = viewer.viewport.getContainerSize().x;
        return (viewer.viewport.getHomeZoom() * cw) / viewer.world.getContentFactor();
    }
    /** World/image-pixel AABB of the currently visible CSS viewport (+ optional CSS padding). */
    getVisibleWorldRect(paddingCss = 0) {
        const cam = this.camera || this._applyView();
        if (!cam)
            return null;
        const pad = Number.isFinite(Number(paddingCss)) ? Number(paddingCss) : 0;
        const w = this.cssW || 1280;
        const h = this.cssH || 800;
        const corners = [
            cssToWorld$1(cam, -pad, -pad),
            cssToWorld$1(cam, w + pad, -pad),
            cssToWorld$1(cam, w + pad, h + pad),
            cssToWorld$1(cam, -pad, h + pad),
        ];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const p of corners) {
            if (p.x < minX)
                minX = p.x;
            if (p.x > maxX)
                maxX = p.x;
            if (p.y < minY)
                minY = p.y;
            if (p.y > maxY)
                maxY = p.y;
        }
        return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
    }
    correctionTempShapeBounds = (shape) => {
        if (!shape)
            return;
        this.bounds.remove(getBounds(shape, this), (a, b) => a.id === b.id);
        this.bounds.insert(getBounds(shape, this));
    };
    // Kept for mouse-handler compatibility. In 2.0 points are rendered from the
    // committed shape layer; there is no separate point mesh rebuild anymore.
    generatePoints() { }
    getShapeCenter(shape) {
        const { maxX, minX, maxY, minY } = getBounds(shape, this);
        return { x: (maxX + minX) / 2, y: (maxY + minY) / 2 };
    }
    moveToShape(shape = null, immediately = false) {
        if (!shape)
            return;
        if (shape.id === this.tempShape?.id)
            shape = this.tempShape;
        const viewport = this.viewer.viewport;
        const center = this.getShapeCenter(shape);
        const osdPoint = viewport.imageToViewportCoordinates(center.x, center.y);
        viewport.panTo(osdPoint, immediately);
    }
    updateCursor() {
        let cursor = "default";
        if (this.mode !== this.tools.move)
            cursor = "crosshair";
        else if (this.hoverAnchor)
            cursor = "pointer";
        else if (this.hoverShape) {
            if (this.tempShape && this.hoverShape.id === this.tempShape.id) {
                cursor = this.mouse.isPressed ? "grabbing" : "grab";
            }
            else
                cursor = "pointer";
        }
        else if (this.hoverCloudPoint)
            cursor = "pointer";
        this.viewer.canvas.style.cursor = cursor;
    }
    /** Combined runtime stats for demos / acceptance tests. */
    getStats() {
        return {
            shapeCount: this.shapes.length,
            pointCloudCount: this._pointCloudInfo?.count ?? 0,
            pointCloudBaseCount: this.pointCloudBaseDataset?.n ?? 0,
            pointCloudFilter: this.getPointCloudFilter(),
            pointWorker: !!this._pointWorker && this._pointWorkerBase,
            pointCloudInfo: this._pointCloudInfo,
            shape: this.shapeRenderer?.getStats?.() ?? null,
            point: this.pointRenderer?.getState?.() ?? null,
            lastRender: this._lastRender,
            dpr: this.dpr,
            shapeDpr: this.shapeDpr,
            adaptiveShapeDpr: this.conf.adaptiveShapeDpr !== false,
            shapeDprMode: this._shapeDprMode,
            css: { w: this.cssW, h: this.cssH },
            camera: this.camera
                ? {
                    m00: this.camera.m00,
                    m01: this.camera.m01,
                    m10: this.camera.m10,
                    m11: this.camera.m11,
                    tx: this.camera.tx,
                    ty: this.camera.ty,
                    scale: this.camera.scale,
                    rotation: this.camera.rotation,
                    flipped: this.camera.flipped,
                }
                : null,
            mode: this.mode,
            tempShapeId: this.tempShape?.id ?? null,
            hoverShapeId: this.hoverShape?.id ?? null,
            hoverCloudIndex: this.hoverCloudPoint?.index ?? null,
            renderErrors: this._renderErrors,
        };
    }
    parseColor(color) {
        if (typeof color === "number")
            return color;
        return parseInt(String(color).replace("#", "0x"), 16);
    }
    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._shapeSettleTimer) {
            clearTimeout(this._shapeSettleTimer);
            this._shapeSettleTimer = 0;
        }
        if (this._renderQueued)
            cancelAnimationFrame(this._renderQueued);
        this._renderQueued = 0;
        this._removeMouseTracker();
        window.removeEventListener("keydown", this._keyHandler);
        window.removeEventListener("resize", this._onWindowResize);
        try {
            this._resizeObserver?.disconnect();
        }
        catch {
            /* ignore */
        }
        try {
            this.viewer.removeHandler("update-viewport", this._onViewport);
            this.viewer.removeHandler("resize", this._onViewerResize);
        }
        catch {
            /* ignore */
        }
        try {
            this.overlay?.destroy?.();
            this.shapeRenderer?.destroy?.();
            this.pointRenderer?.destroy?.();
        }
        catch {
            /* ignore */
        }
        for (const c of [this._overlayCanvas, this._shapeCanvas, this._pointCanvas]) {
            try {
                c?.remove();
            }
            catch {
                /* ignore */
            }
        }
        try {
            this.viewer.canvas.style.cursor = "";
        }
        catch {
            /* ignore */
        }
        this.tempShape = null;
        this.hoverShape = null;
        this.hoverCloudPoint = null;
    }
}

// Doodle factory. Keeps the v1 call style: createDoodle({ viewer, ...callbacks }).
const createDoodle = (conf) => new Doodle(conf);

export { Doodle, createDoodle, createDoodle as default };
