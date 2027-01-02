// warehouseAR.js
// Mini Projek AR Advanced (RKK-0601) — Topik #12: AR Inspeksi Gudang & Stok Rak Logistik
// Mahasiswa: Nifary Yunus Rahman (42240208) | Kelas: 5B-2024
// Engine: PlayCanvas.com (Transparent Canvas + WebRTC Camera + Mode 3D Orbit Fallback)
// Pasang skrip ini pada Entity "Camera" di PlayCanvas Hierarchy.

var WarehouseAR = pc.createScript('warehouseAR');

WarehouseAR.attributes.add('namaMahasiswa', {
    type: 'string',
    default: 'Nifary Yunus Rahman',
    title: 'Nama Mahasiswa'
});

WarehouseAR.attributes.add('nimMahasiswa', {
    type: 'string',
    default: '42240208',
    title: 'NIM Mahasiswa'
});

WarehouseAR.attributes.add('cloudJsonUrl', {
    type: 'string',
    default: 'https://raw.githubusercontent.com/nifaryyrDev/ar-inspeksi-gudang-42240208/main/stok_gudang.json',
    title: 'URL Cloud JSON',
    description: 'Raw URL GitHub stok_gudang.json (tanpa token rahasia)'
});

WarehouseAR.attributes.add('pollInterval', {
    type: 'number',
    default: 15,
    title: 'Interval Auto-Refresh (detik)',
    description: 'Isi 0 untuk refresh manual saja'
});

WarehouseAR.attributes.add('startInArMode', {
    type: 'boolean',
    default: true,
    title: 'Mulai di Mode Kamera AR',
    description: 'Otomatis mencoba WebRTC AR saat dibuka; fallback ke 3D Orbit jika kamera ditolak'
});

// Snapshot lokal untuk Offline Cache awal jika belum pernah sync online
var DEFAULT_STOCK_DATA = {
    gudang: 'Gudang Logistik STMIK',
    update_terakhir: '2026-12-31',
    kapasitas_total: 6,
    items: [
        { id: 'Box_A1', nama: 'Paket Elektronik', rak: 'A1', stok: 25, status: 'Tersedia' },
        { id: 'Box_A2', nama: 'Kardus Aksesori', rak: 'A2', stok: 4, status: 'Menipis' },
        { id: 'Box_B1', nama: 'Kabel Fiber Optic', rak: 'B1', stok: 0, status: 'Habis' },
        { id: 'Box_B2', nama: 'Router WiFi Dual-Band', rak: 'B2', stok: 18, status: 'Tersedia' },
        { id: 'Box_C1', nama: 'Power Supply Unit', rak: 'C1', stok: 2, status: 'Menipis' },
        { id: 'Box_C2', nama: 'Sensor IoT Gudang', rak: 'C2', stok: 30, status: 'Tersedia' }
    ]
};

var CACHE_STORAGE_KEY = 'wh_ar_stok_gudang_cache_v1';

// Posisi slot rak default (3 tingkat x 2 kolom) dalam koordinat lokal rak
var SLOT_POSITIONS = {
    A1: [-0.155, 0.785, 0],
    A2: [ 0.155, 0.785, 0],
    B1: [-0.155, 0.475, 0],
    B2: [ 0.155, 0.475, 0],
    C1: [-0.155, 0.165, 0],
    C2: [ 0.155, 0.165, 0]
};

WarehouseAR.prototype.initialize = function () {
    // State internal & objek reusable untuk mencegah GC berat di update()
    this._cameraEntity = (this.entity && this.entity.camera) ? this.entity : this._findCameraEntity(this.app.root);
    this._savedCamLayers = (this._cameraEntity && this._cameraEntity.camera && Array.isArray(this._cameraEntity.camera.layers))
        ? this._cameraEntity.camera.layers.slice()
        : null;
    this._rackRoot = null;
    this._floorPlane = null;
    this._boxMap = {};
    this._boxList = [];
    this._selectedId = null;

    this._stockData = DEFAULT_STOCK_DATA;
    this._isOrbitMode = !this.startInArMode;
    this._simulateOffline = false;
    this._isOfflineData = false;
    this._connStatus = 'MEMUAT...';
    this._modeNotice = '';
    this._latencyMs = 0;
    this._syncTimer = 0;

    // Penghitung FPS ringan
    this._deltaAvg = 1 / 60;
    this._fps = 60;
    this._fpsMin = 60;
    this._warmup = 1.0;
    this._hudTimer = 0;
    this._pulseTime = 0;

    // Parameter kamera & orbit
    this._rackAnchor = new pc.Vec3(0, 0, -1.55);
    this._orbitTarget = new pc.Vec3(0, 0.47, -1.55);
    this._orbitYaw = 18;
    this._orbitPitch = 14;
    this._orbitDistance = this._getDefaultDistance();
    this._arRackYaw = 0;

    // State pointer/sentuh untuk bedakan tap vs geser (orbit)
    this._isPointerDown = false;
    this._dragMoved = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._lastTouchAt = 0;
    this._pinchDist = 0;

    // Reusable math objects untuk raycasting
    this._ray = new pc.Ray();
    this._hitPos = new pc.Vec3();
    this._aabb = new pc.BoundingBox();
    this._audioCtx = null;

    // Palet warna status stok (dibuat sekali)
    this._palette = {
        tersedia: {
            diffuse: new pc.Color(0.13, 0.77, 0.37),
            emissive: new pc.Color(0.02, 0.14, 0.06),
            selectedEmissive: new pc.Color(0.08, 0.36, 0.16),
            badge: '#22c55e',
            label: 'Tersedia'
        },
        menipis: {
            diffuse: new pc.Color(0.96, 0.62, 0.04),
            emissive: new pc.Color(0.16, 0.09, 0.01),
            selectedEmissive: new pc.Color(0.38, 0.22, 0.02),
            badge: '#f59e0b',
            label: 'Menipis'
        },
        habis: {
            diffuse: new pc.Color(0.94, 0.27, 0.27),
            emissive: new pc.Color(0.20, 0.03, 0.03),
            selectedEmissive: new pc.Color(0.42, 0.08, 0.08),
            badge: '#ef4444',
            label: 'Habis'
        }
    };

    this._ensureLighting();
    this._buildRackIfNeeded();
    this._buildUi();
    this._bindInputs();

    // Terapkan cache awal agar 3D rak langsung berwarna sebelum fetch selesai
    var cached = this._readCache();
    this._applyStockData(cached || DEFAULT_STOCK_DATA, true, 0, 'OFFLINE CACHE');

    // Sinkronkan mode awal (AR WebRTC atau 3D Orbit Fallback)
    if (this._isOrbitMode) {
        this._activateOrbitMode('Mode 3D Orbit Aktif (Kamera Mati)');
    } else {
        this._activateArMode();
    }

    // Ambil data terbaru dari Cloud JSON
    this.syncCloudJson();

    var self = this;
    if (this.on) {
        this.on('destroy', function () {
            self._cleanup();
        });
    }
};

// ============================================================================
// 1. PENCARIAN KAMERA, PENCAHAYAAN, & PEMBANGUNAN RAK 3D PRIMITIF RINGAN
// ============================================================================

WarehouseAR.prototype._findCameraEntity = function (node) {
    if (!node) return null;
    if (node.camera) return node;
    var children = node.children || [];
    for (var i = 0; i < children.length; i++) {
        var found = this._findCameraEntity(children[i]);
        if (found) return found;
    }
    return null;
};

WarehouseAR.prototype._findLightEntity = function (node) {
    if (!node) return null;
    if (node.light) return node;
    var children = node.children || [];
    for (var i = 0; i < children.length; i++) {
        var found = this._findLightEntity(children[i]);
        if (found) return found;
    }
    return null;
};

WarehouseAR.prototype._ensureLighting = function () {
    if (this.app && this.app.scene) {
        this.app.scene.ambientLight = new pc.Color(0.36, 0.39, 0.44);
    }
    var lightEnt = this._findLightEntity(this.app.root);
    if (!lightEnt) {
        lightEnt = new pc.Entity('WarehouseDirLight');
        lightEnt.addComponent('light', {
            type: 'directional',
            color: new pc.Color(1, 0.98, 0.94),
            intensity: 1.25
        });
        lightEnt.setEulerAngles(45, 35, 0);
        this.app.root.addChild(lightEnt);
    }
};

WarehouseAR.prototype._makeMaterial = function (r, g, b, er, eg, eb) {
    var mat = new pc.StandardMaterial();
    mat.diffuse.set(r, g, b);
    mat.emissive.set(er || 0, eg || 0, eb || 0);
    mat.useMetalness = true;
    mat.metalness = 0.12;
    mat.gloss = 0.4;
    mat.update();
    return mat;
};

WarehouseAR.prototype._createPrimitiveBox = function (name, pos, scale, mat, parent) {
    var ent = new pc.Entity(name);
    ent.addComponent('render', {
        type: 'box',
        material: mat
    });
    ent.setLocalPosition(pos[0], pos[1], pos[2]);
    ent.setLocalScale(scale[0], scale[1], scale[2]);
    parent.addChild(ent);
    return ent;
};

WarehouseAR.prototype._buildRackIfNeeded = function () {
    // Jika user sudah membuat Box_A1..Box_C2 atau WarehouseRackRoot di Editor, pakai yang ada
    var existingRoot = this.app.root.findByName('WarehouseRackRoot');
    var firstManualBox = this.app.root.findByName('Box_A1');

    if (existingRoot) {
        this._rackRoot = existingRoot;
        this._floorPlane = existingRoot.findByName('RackFloorPlane');
        this._rackAnchor.copy(existingRoot.getPosition());
        this._orbitTarget.set(this._rackAnchor.x, this._rackAnchor.y + 0.47, this._rackAnchor.z);
    } else if (firstManualBox) {
        // User menaruh Box_* manual tanpa WarehouseRackRoot: fokus ke posisi box manual
        this._rackRoot = firstManualBox.parent && firstManualBox.parent !== this.app.root
            ? firstManualBox.parent
            : null;
        var bp = firstManualBox.getPosition();
        this._orbitTarget.set(bp.x, bp.y, bp.z);
    } else {
        this._rackRoot = new pc.Entity('WarehouseRackRoot');
        this._rackRoot.setPosition(this._rackAnchor.x, this._rackAnchor.y, this._rackAnchor.z);
        this.app.root.addChild(this._rackRoot);

        // Material rangka baja & papan rak ringan
        var frameMat = this._makeMaterial(0.20, 0.25, 0.33, 0.02, 0.02, 0.03);
        var shelfMat = this._makeMaterial(0.35, 0.42, 0.52, 0.02, 0.02, 0.03);
        var floorMat = this._makeMaterial(0.14, 0.19, 0.27, 0, 0, 0);

        // 4 tiang sudut rak (tinggi 0.96 m)
        var pillarOffsets = [
            [-0.31, 0.48, -0.13],
            [ 0.31, 0.48, -0.13],
            [-0.31, 0.48,  0.13],
            [ 0.31, 0.48,  0.13]
        ];
        for (var p = 0; p < pillarOffsets.length; p++) {
            this._createPrimitiveBox('RackPost_' + (p + 1), pillarOffsets[p], [0.028, 0.96, 0.028], frameMat, this._rackRoot);
        }

        // 3 tingkat papan rak (C bawah, B tengah, A atas) + palang atas
        var shelfHeights = [0.07, 0.38, 0.69, 0.945];
        for (var s = 0; s < shelfHeights.length; s++) {
            var thick = (s === 3) ? 0.025 : 0.022;
            var mat = (s === 3) ? frameMat : shelfMat;
            this._createPrimitiveBox('RackShelf_' + s, [0, shelfHeights[s], 0], [0.64, thick, 0.28], mat, this._rackRoot);
        }

        // Alas lantai referensi (tampil jelas di Mode 3D Orbit)
        this._floorPlane = this._createPrimitiveBox('RackFloorPlane', [0, -0.006, 0], [0.95, 0.012, 0.65], floorMat, this._rackRoot);
    }

    // Pastikan seluruh 6 box stok terdaftar dan siap diwarnai/di-raycast
    var items = DEFAULT_STOCK_DATA.items;
    for (var i = 0; i < items.length; i++) {
        this._ensureBoxEntity(items[i], i);
    }
};

WarehouseAR.prototype._ensureBoxEntity = function (item, indexHint) {
    var id = item.id;
    if (this._boxMap[id]) return this._boxMap[id];

    var ent = this.app.root.findByName(id);
    var mat;

    if (!ent) {
        var slotKey = (item.rak || '').toUpperCase();
        var pos = SLOT_POSITIONS[slotKey];
        if (!pos) {
            var row = Math.floor(indexHint / 2);
            var col = indexHint % 2;
            pos = [col === 0 ? -0.155 : 0.155, 0.785 - row * 0.31, 0];
        }

        mat = this._makeMaterial(0.13, 0.77, 0.37, 0.02, 0.12, 0.05);
        ent = this._createPrimitiveBox(id, pos, [0.19, 0.16, 0.19], mat, this._rackRoot || this.app.root);

        // Strip label/lakban kecil di sisi depan box agar tampil seperti kardus logistik
        var tapeMat = this._makeMaterial(0.95, 0.96, 0.98, 0.05, 0.05, 0.05);
        this._createPrimitiveBox(id + '_Label', [0, 0.12, 0.51], [0.58, 0.24, 0.03], tapeMat, ent);
    } else {
        var comp = ent.render || ent.model;
        if (comp && comp.meshInstances && comp.meshInstances.length > 0 && comp.meshInstances[0].material) {
            mat = comp.meshInstances[0].material.clone();
            comp.meshInstances[0].material = mat;
        } else {
            mat = this._makeMaterial(0.13, 0.77, 0.37, 0.02, 0.12, 0.05);
        }
    }

    var entry = {
        id: id,
        entity: ent,
        material: mat,
        baseScale: ent.getLocalScale().clone(),
        item: item,
        statusKey: 'tersedia'
    };

    this._boxMap[id] = entry;
    this._boxList.push(entry);
    return entry;
};

// ============================================================================
// 2. CLOUD JSON FETCH (stok_gudang.json) & OFFLINE CACHE
// ============================================================================

WarehouseAR.prototype.syncCloudJson = function () {
    var self = this;

    if (this._simulateOffline) {
        var simCached = this._readCache() || this._stockData || DEFAULT_STOCK_DATA;
        this._applyStockData(simCached, true, 0, 'OFFLINE CACHE (Simulasi)');
        return;
    }

    var url = (this.cloudJsonUrl || '').trim();
    if (!url) {
        var noUrlCached = this._readCache() || DEFAULT_STOCK_DATA;
        this._applyStockData(noUrlCached, true, 0, 'OFFLINE CACHE (URL Kosong)');
        return;
    }

    this._connStatus = 'SINKRONISASI...';
    this._renderHud();

    var started = performance.now();
    var sep = url.indexOf('?') !== -1 ? '&' : '?';

    fetch(url + sep + 't=' + Date.now(), { cache: 'no-store' })
        .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        })
        .then(function (json) {
            var ms = Math.round(performance.now() - started);
            if (!json || !Array.isArray(json.items)) {
                throw new Error('Format JSON tidak valid');
            }
            self._writeCache(json);
            self._applyStockData(json, false, ms, 'ONLINE (' + ms + ' ms)');
        })
        .catch(function () {
            var ms = Math.round(performance.now() - started);
            var fallback = self._readCache() || DEFAULT_STOCK_DATA;
            self._applyStockData(fallback, true, ms, 'OFFLINE CACHE');
        });
};

WarehouseAR.prototype._readCache = function () {
    try {
        var raw = localStorage.getItem(CACHE_STORAGE_KEY);
        if (!raw) return null;
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.items)) return parsed;
    } catch (e) {}
    return null;
};

WarehouseAR.prototype._writeCache = function (data) {
    try {
        localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {}
};

WarehouseAR.prototype._resolveStatusKey = function (item) {
    var statusText = (item.status || '').toLowerCase().trim();
    if (statusText === 'habis') return 'habis';
    if (statusText === 'menipis') return 'menipis';
    if (statusText === 'tersedia') return 'tersedia';

    var stok = Number(item.stok);
    if (!isNaN(stok)) {
        if (stok <= 0) return 'habis';
        if (stok <= 5) return 'menipis';
    }
    return 'tersedia';
};

WarehouseAR.prototype._applyStockData = function (data, isOffline, latencyMs, badgeLabel) {
    this._stockData = data;
    this._isOfflineData = !!isOffline;
    this._latencyMs = latencyMs || 0;
    this._connStatus = badgeLabel || (isOffline ? 'OFFLINE CACHE' : 'ONLINE');

    var items = Array.isArray(data.items) ? data.items : [];
    for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (!item || !item.id) continue;

        var entry = this._ensureBoxEntity(item, i);
        entry.item = item;
        entry.statusKey = this._resolveStatusKey(item);

        this._applyBoxVisual(entry, entry.id === this._selectedId);
    }

    // Perbarui kartu detail jika ada box yang sedang dipilih
    if (this._selectedId && this._boxMap[this._selectedId]) {
        this._showBoxDetail(this._boxMap[this._selectedId]);
    }
    this._renderHud();
};

WarehouseAR.prototype._applyBoxVisual = function (entry, isSelected) {
    if (!entry || !entry.material) return;
    var scheme = this._palette[entry.statusKey] || this._palette.tersedia;
    entry.material.diffuse.copy(scheme.diffuse);
    entry.material.emissive.copy(isSelected ? scheme.selectedEmissive : scheme.emissive);
    entry.material.update();
};

// ============================================================================
// 3. MODE KAMERA AR (WEBRTC TRANSPARENT CANVAS) & MODE 3D ORBIT FALLBACK
// ============================================================================

WarehouseAR.prototype._getDefaultDistance = function () {
    var w = window.innerWidth || 800;
    var h = window.innerHeight || 600;
    var aspect = w / Math.max(1, h);
    return aspect < 0.75 ? 2.25 : 1.75;
};

WarehouseAR.prototype.toggleArOrbitMode = function () {
    this._modeNotice = '';
    if (this._isOrbitMode) {
        this._activateArMode();
    } else {
        this._activateOrbitMode('Mode 3D Orbit Aktif (Kamera Mati)');
    }
};

WarehouseAR.prototype._activateArMode = function () {
    var self = this;
    this._isOrbitMode = false;
    this._modeNotice = '';

    // Siapkan kanvas transparan agar feed kamera WebRTC di belakang terlihat
    this._setCanvasTransparency(true);
    if (this._floorPlane) this._floorPlane.enabled = false;

    this._rackAnchor.set(0, 0, -1.55);
    if (this._rackRoot) {
        this._rackRoot.setPosition(this._rackAnchor);
        this._rackRoot.setLocalEulerAngles(0, this._arRackYaw, 0);
    }
    this._positionArCamera();
    this._updateButtonsUi();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this._activateOrbitMode('WebRTC tidak didukung → Mode 3D Orbit');
        return;
    }

    if (document.getElementById('wh-ar-cam-video')) {
        this._renderHud();
        return;
    }

    var video = document.createElement('video');
    video.id = 'wh-ar-cam-video';
    video.setAttribute('autoplay', '');
    video.setAttribute('playsinline', '');
    video.muted = true;
    video.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;pointer-events:none;';
    document.body.prepend(video);

    navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
    }).then(function (stream) {
        if (self._isOrbitMode) {
            self._stopTracks(stream);
            video.remove();
            return;
        }
        video.srcObject = stream;
        self._renderHud();
    }).catch(function () {
        video.remove();
        self._activateOrbitMode('Izin kamera ditolak/tidak ada → Mode 3D Orbit');
    });
};

WarehouseAR.prototype._activateOrbitMode = function (reasonText) {
    this._isOrbitMode = true;
    this._modeNotice = reasonText || '';

    // Matikan seluruh video track WebRTC demi privasi & hemat baterai
    this._stopWebRtcCamera();
    this._setCanvasTransparency(false);

    if (this._floorPlane) this._floorPlane.enabled = true;
    if (this._rackRoot) {
        this._rackRoot.setPosition(this._rackAnchor);
        this._rackRoot.setLocalEulerAngles(0, 0, 0);
    }

    this._orbitDistance = this._getDefaultDistance();
    this._updateOrbitCamera();
    this._updateButtonsUi();
    this._renderHud(reasonText);
};

WarehouseAR.prototype._setCanvasTransparency = function (isTransparent) {
    var canvas = this.app && this.app.graphicsDevice ? this.app.graphicsDevice.canvas : null;
    if (canvas) {
        if (getComputedStyle(canvas).position === 'static') {
            canvas.style.position = 'relative';
        }
        canvas.style.zIndex = '1';
        canvas.style.backgroundColor = isTransparent ? 'transparent' : '#0f172a';
    }
    document.documentElement.style.backgroundColor = isTransparent ? 'transparent' : '#0f172a';
    document.body.style.backgroundColor = isTransparent ? 'transparent' : '#0f172a';

    if (this._cameraEntity && this._cameraEntity.camera) {
        var cam = this._cameraEntity.camera;
        cam.clearColorBuffer = true;
        cam.clearColor = isTransparent
            ? new pc.Color(0, 0, 0, 0)
            : new pc.Color(0.06, 0.09, 0.16, 1.0);

        // Sembunyikan layer Skybox saat mode AR transparan agar feed WebRTC tidak tertutup skybox
        if (this._savedCamLayers && typeof pc.LAYERID_SKYBOX !== 'undefined') {
            var baseLayers = this._savedCamLayers.filter(function (id) {
                return id !== pc.LAYERID_SKYBOX;
            });
            cam.layers = baseLayers;
        }
    }
};

WarehouseAR.prototype._positionArCamera = function () {
    if (!this._cameraEntity) return;
    var d = this._getDefaultDistance();
    this._cameraEntity.setPosition(0, 0.54, this._rackAnchor.z + d);
    this._cameraEntity.lookAt(0, 0.47, this._rackAnchor.z);
};

WarehouseAR.prototype._updateOrbitCamera = function () {
    if (!this._cameraEntity) return;
    var yawRad = this._orbitYaw * pc.math.DEG_TO_RAD;
    var pitchRad = this._orbitPitch * pc.math.DEG_TO_RAD;

    var cosP = Math.cos(pitchRad);
    var cx = this._orbitTarget.x + this._orbitDistance * cosP * Math.sin(yawRad);
    var cy = this._orbitTarget.y + this._orbitDistance * Math.sin(pitchRad);
    var cz = this._orbitTarget.z + this._orbitDistance * cosP * Math.cos(yawRad);

    this._cameraEntity.setPosition(cx, cy, cz);
    this._cameraEntity.lookAt(this._orbitTarget);
};

WarehouseAR.prototype._stopTracks = function (stream) {
    if (stream && stream.getTracks) {
        var tracks = stream.getTracks();
        for (var i = 0; i < tracks.length; i++) {
            tracks[i].stop();
        }
    }
};

WarehouseAR.prototype._stopWebRtcCamera = function () {
    var vid = document.getElementById('wh-ar-cam-video');
    if (vid) {
        this._stopTracks(vid.srcObject);
        vid.srcObject = null;
        vid.remove();
    }
};

// ============================================================================
// 4. INTERAKSI TAP RAYCASTING & KONTROL ORBIT SENTUH / MOUSE
// ============================================================================

WarehouseAR.prototype._bindInputs = function () {
    var self = this;

    this._onMouseDown = function (e) {
        if (Date.now() - self._lastTouchAt < 500) return;
        if (e.button !== pc.MOUSEBUTTON_LEFT) return;
        if (e.event && e.event.target !== self.app.graphicsDevice.canvas) return;

        self._isPointerDown = true;
        self._dragMoved = 0;
        self._lastX = e.x;
        self._lastY = e.y;
    };

    this._onMouseMove = function (e) {
        if (Date.now() - self._lastTouchAt < 500) return;
        if (!self._isPointerDown) return;
        self._handleDrag(e.x, e.y);
    };

    this._onMouseUp = function (e) {
        if (Date.now() - self._lastTouchAt < 500) return;
        if (!self._isPointerDown) return;
        self._isPointerDown = false;
        if (self._dragMoved < 10) {
            self._pickBoxAt(e.x, e.y);
        }
    };

    this._onMouseWheel = function (e) {
        if (!self._isOrbitMode) return;
        var delta = (typeof e.wheelDelta === 'number') ? e.wheelDelta : (e.wheel || 0);
        self._orbitDistance = pc.math.clamp(self._orbitDistance - delta * 0.14, 1.05, 4.2);
        self._updateOrbitCamera();
    };

    this._onTouchStart = function (e) {
        self._lastTouchAt = Date.now();
        if (e.event && e.event.target !== self.app.graphicsDevice.canvas) return;

        if (e.touches.length === 1) {
            self._isPointerDown = true;
            self._dragMoved = 0;
            self._lastX = e.touches[0].x;
            self._lastY = e.touches[0].y;
            self._pinchDist = 0;
        } else if (e.touches.length === 2) {
            self._isPointerDown = false;
            self._pinchDist = self._calcTouchDist(e.touches[0], e.touches[1]);
        }
    };

    this._onTouchMove = function (e) {
        self._lastTouchAt = Date.now();
        if (e.touches.length === 1 && self._isPointerDown) {
            self._handleDrag(e.touches[0].x, e.touches[0].y);
        } else if (e.touches.length === 2 && self._isOrbitMode) {
            var d = self._calcTouchDist(e.touches[0], e.touches[1]);
            if (self._pinchDist > 0) {
                var delta = d - self._pinchDist;
                self._orbitDistance = pc.math.clamp(self._orbitDistance - delta * 0.005, 1.05, 4.2);
                self._updateOrbitCamera();
            }
            self._pinchDist = d;
        }
    };

    this._onTouchEnd = function (e) {
        self._lastTouchAt = Date.now();
        if (e.touches.length === 0 && self._isPointerDown) {
            self._isPointerDown = false;
            if (self._dragMoved < 12 && e.changedTouches && e.changedTouches.length > 0) {
                self._pickBoxAt(e.changedTouches[0].x, e.changedTouches[0].y);
            }
        }
        if (e.touches.length < 2) self._pinchDist = 0;
    };

    this._onTouchCancel = function () {
        self._isPointerDown = false;
        self._pinchDist = 0;
    };

    if (this.app.mouse) {
        this.app.mouse.on(pc.EVENT_MOUSEDOWN, this._onMouseDown, this);
        this.app.mouse.on(pc.EVENT_MOUSEMOVE, this._onMouseMove, this);
        this.app.mouse.on(pc.EVENT_MOUSEUP, this._onMouseUp, this);
        this.app.mouse.on(pc.EVENT_MOUSEWHEEL, this._onMouseWheel, this);
    }
    if (this.app.touch) {
        this.app.touch.on(pc.EVENT_TOUCHSTART, this._onTouchStart, this);
        this.app.touch.on(pc.EVENT_TOUCHMOVE, this._onTouchMove, this);
        this.app.touch.on(pc.EVENT_TOUCHEND, this._onTouchEnd, this);
        this.app.touch.on(pc.EVENT_TOUCHCANCEL, this._onTouchCancel, this);
    }
};

WarehouseAR.prototype._calcTouchDist = function (t0, t1) {
    var dx = t0.x - t1.x;
    var dy = t0.y - t1.y;
    return Math.sqrt(dx * dx + dy * dy);
};

WarehouseAR.prototype._handleDrag = function (x, y) {
    var dx = x - this._lastX;
    var dy = y - this._lastY;
    this._lastX = x;
    this._lastY = y;
    this._dragMoved += Math.abs(dx) + Math.abs(dy);

    if (this._isOrbitMode) {
        this._orbitYaw -= dx * 0.35;
        this._orbitPitch = pc.math.clamp(this._orbitPitch + dy * 0.25, -4, 60);
        this._updateOrbitCamera();
    } else if (this._rackRoot) {
        // Di mode AR, geser horizontal memutar miniatur rak agar semua sisi bisa dicek
        this._arRackYaw += dx * 0.35;
        this._rackRoot.setLocalEulerAngles(0, this._arRackYaw, 0);
    }
};

WarehouseAR.prototype._pickBoxAt = function (screenX, screenY) {
    if (!this._cameraEntity || !this._cameraEntity.camera) return;
    var cam = this._cameraEntity.camera;

    cam.screenToWorld(screenX, screenY, cam.nearClip, this._ray.origin);
    cam.screenToWorld(screenX, screenY, cam.farClip, this._ray.direction);
    this._ray.direction.sub(this._ray.origin).normalize();

    var closestEntry = null;
    var minDistSq = Infinity;

    for (var i = 0; i < this._boxList.length; i++) {
        var entry = this._boxList[i];
        var comp = entry.entity.render || entry.entity.model;
        if (!comp || !comp.meshInstances || comp.meshInstances.length === 0) continue;

        this._aabb.copy(comp.meshInstances[0].aabb);
        for (var m = 1; m < comp.meshInstances.length; m++) {
            this._aabb.add(comp.meshInstances[m].aabb);
        }

        if (this._aabb.intersectsRay(this._ray, this._hitPos)) {
            var dSq = this._hitPos.distanceSq(this._ray.origin);
            if (dSq < minDistSq) {
                minDistSq = dSq;
                closestEntry = entry;
            }
        }
    }

    if (closestEntry) {
        this._selectBox(closestEntry);
    } else {
        this._clearSelection();
    }
};

WarehouseAR.prototype._selectBox = function (entry) {
    var prevId = this._selectedId;
    this._selectedId = entry.id;

    if (prevId && this._boxMap[prevId] && prevId !== entry.id) {
        var prev = this._boxMap[prevId];
        prev.entity.setLocalScale(prev.baseScale);
        this._applyBoxVisual(prev, false);
    }

    this._applyBoxVisual(entry, true);
    this._showBoxDetail(entry);
    this._playTapTone(entry.statusKey);
};

WarehouseAR.prototype._clearSelection = function () {
    if (this._selectedId && this._boxMap[this._selectedId]) {
        var prev = this._boxMap[this._selectedId];
        prev.entity.setLocalScale(prev.baseScale);
        this._applyBoxVisual(prev, false);
    }
    this._selectedId = null;
    if (this._detailCard) {
        this._detailCard.style.display = 'none';
    }
};

WarehouseAR.prototype._playTapTone = function (statusKey) {
    try {
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!this._audioCtx) this._audioCtx = new AudioCtx();
        if (this._audioCtx.state === 'suspended') this._audioCtx.resume();

        var osc = this._audioCtx.createOscillator();
        var gain = this._audioCtx.createGain();
        var freq = statusKey === 'habis' ? 320 : (statusKey === 'menipis' ? 480 : 660);

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, this._audioCtx.currentTime);
        gain.gain.setValueAtTime(0.06, this._audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this._audioCtx.currentTime + 0.12);

        osc.connect(gain);
        gain.connect(this._audioCtx.destination);
        osc.start();
        osc.stop(this._audioCtx.currentTime + 0.12);
    } catch (e) {}
};

// ============================================================================
// 5. HUD ATAS, KARTU DETAIL BARANG, & TOMBOL BAWAH (THUMB ZONE)
// ============================================================================

WarehouseAR.prototype._buildUi = function () {
    var oldRoot = document.getElementById('wh-ar-root');
    if (oldRoot) oldRoot.remove();

    var stopProp = function (el) {
        var events = ['pointerdown', 'mousedown', 'touchstart', 'click'];
        for (var i = 0; i < events.length; i++) {
            el.addEventListener(events[i], function (e) { e.stopPropagation(); });
        }
    };

    var root = document.createElement('div');
    root.id = 'wh-ar-root';
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999;font-family:system-ui,-apple-system,sans-serif;';

    // HUD Atas: Identitas, FPS, Status Koneksi, & Ringkasan Kapasitas Rak
    var hud = document.createElement('div');
    hud.id = 'wh-ar-hud';
    hud.style.cssText =
        'position:fixed;top:10px;left:10px;right:10px;max-width:480px;margin:0 auto;pointer-events:auto;' +
        'background:rgba(15,23,42,0.88);color:#f8fafc;padding:10px 12px;border-radius:12px;' +
        'border:1px solid rgba(56,189,248,0.45);box-shadow:0 4px 16px rgba(0,0,0,0.35);font-size:11.5px;line-height:1.45;';
    stopProp(hud);

    this._hudTitle = document.createElement('div');
    this._hudTitle.style.cssText = 'font-weight:700;color:#f8fafc;display:flex;justify-content:space-between;gap:8px;';

    this._hudIdentity = document.createElement('span');
    this._hudFps = document.createElement('span');
    this._hudFps.style.cssText = 'color:#38bdf8;white-space:nowrap;';
    this._hudTitle.appendChild(this._hudIdentity);
    this._hudTitle.appendChild(this._hudFps);

    this._hudConn = document.createElement('div');
    this._hudConn.style.cssText = 'color:#cbd5e1;margin-top:2px;';

    this._hudSummary = document.createElement('div');
    this._hudSummary.style.cssText = 'color:#e2e8f0;font-weight:600;margin-top:2px;';

    this._hudHint = document.createElement('div');
    this._hudHint.style.cssText = 'color:#94a3b8;font-size:10.5px;margin-top:2px;';

    hud.appendChild(this._hudTitle);
    hud.appendChild(this._hudConn);
    hud.appendChild(this._hudSummary);
    hud.appendChild(this._hudHint);

    // Kartu Detail Barang saat box di-tap (muncul di atas Thumb Zone)
    var detail = document.createElement('div');
    detail.id = 'wh-ar-detail';
    detail.style.cssText =
        'display:none;position:fixed;bottom:72px;left:10px;right:10px;max-width:440px;margin:0 auto;pointer-events:auto;' +
        'background:rgba(15,23,42,0.92);color:#f8fafc;padding:10px 12px;border-radius:12px;' +
        'border:1px solid rgba(148,163,184,0.45);box-shadow:0 4px 18px rgba(0,0,0,0.4);font-size:12px;';
    stopProp(detail);

    var detailHeader = document.createElement('div');
    detailHeader.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;';

    this._detailName = document.createElement('div');
    this._detailName.style.cssText = 'font-weight:700;font-size:13px;color:#ffffff;';

    this._detailBadge = document.createElement('span');
    this._detailBadge.style.cssText = 'padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;color:#0f172a;';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.style.cssText =
        'border:0;background:rgba(148,163,184,0.22);color:#f8fafc;width:24px;height:24px;' +
        'border-radius:999px;font-size:15px;line-height:1;cursor:pointer;margin-left:4px;';
    var self = this;
    closeBtn.addEventListener('click', function () { self._clearSelection(); });

    var rightWrap = document.createElement('div');
    rightWrap.style.cssText = 'display:flex;align-items:center;';
    rightWrap.appendChild(this._detailBadge);
    rightWrap.appendChild(closeBtn);

    detailHeader.appendChild(this._detailName);
    detailHeader.appendChild(rightWrap);

    this._detailMeta = document.createElement('div');
    this._detailMeta.style.cssText = 'color:#cbd5e1;font-size:11.5px;';

    detail.appendChild(detailHeader);
    detail.appendChild(this._detailMeta);
    this._detailCard = detail;

    // Area Tombol Bawah (Thumb Zone)
    var bar = document.createElement('div');
    bar.id = 'wh-ar-bar';
    bar.style.cssText =
        'position:fixed;bottom:12px;left:10px;right:10px;max-width:540px;margin:0 auto;pointer-events:auto;' +
        'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;';
    stopProp(bar);

    var mkBtn = function (id, txt, bg, fn) {
        var b = document.createElement('button');
        b.id = id;
        b.type = 'button';
        b.textContent = txt;
        b.style.cssText =
            'min-height:42px;padding:9px 13px;border:0;border-radius:999px;color:#fff;font-weight:700;' +
            'font-size:11.5px;cursor:pointer;background:' + bg + ';box-shadow:0 3px 10px rgba(0,0,0,0.35);';
        b.addEventListener('click', fn);
        return b;
    };

    this._btnMode = mkBtn('wh-btn-mode', 'Mode 3D Orbit', '#0d9488', function () { self.toggleArOrbitMode(); });
    this._btnRefresh = mkBtn('wh-btn-refresh', 'Refresh JSON', '#2563eb', function () { self.syncCloudJson(); });
    this._btnOffline = mkBtn('wh-btn-offline', 'Simulasi Offline: OFF', '#475569', function () { self.toggleOfflineSim(); });
    this._btnReset = mkBtn('wh-btn-reset', 'Reset View', '#334155', function () { self.resetView(); });

    bar.appendChild(this._btnMode);
    bar.appendChild(this._btnRefresh);
    bar.appendChild(this._btnOffline);
    bar.appendChild(this._btnReset);

    root.appendChild(hud);
    root.appendChild(detail);
    root.appendChild(bar);
    document.body.appendChild(root);
    this._uiRoot = root;
};

WarehouseAR.prototype.toggleOfflineSim = function () {
    this._simulateOffline = !this._simulateOffline;
    this._updateButtonsUi();
    this.syncCloudJson();
};

WarehouseAR.prototype.resetView = function () {
    this._modeNotice = '';
    this._arRackYaw = 0;
    this._orbitYaw = 18;
    this._orbitPitch = 14;
    this._orbitDistance = this._getDefaultDistance();

    if (this._rackRoot) {
        this._rackRoot.setPosition(this._rackAnchor);
        this._rackRoot.setLocalEulerAngles(0, 0, 0);
    }
    if (this._isOrbitMode) {
        this._updateOrbitCamera();
    } else {
        this._positionArCamera();
    }
    this._renderHud('Posisi tampilan rak direset');
};

WarehouseAR.prototype._updateButtonsUi = function () {
    if (this._btnMode) {
        this._btnMode.textContent = this._isOrbitMode ? 'Kamera AR (WebRTC)' : 'Mode 3D Orbit';
        this._btnMode.style.background = this._isOrbitMode ? '#0f766e' : '#0284c7';
    }
    if (this._btnOffline) {
        this._btnOffline.textContent = this._simulateOffline ? 'Simulasi Offline: ON' : 'Simulasi Offline: OFF';
        this._btnOffline.style.background = this._simulateOffline ? '#b45309' : '#475569';
    }
};

WarehouseAR.prototype._showBoxDetail = function (entry) {
    if (!this._detailCard || !entry || !entry.item) return;
    var item = entry.item;
    var scheme = this._palette[entry.statusKey] || this._palette.tersedia;

    this._detailName.textContent = (item.nama || entry.id) + ' (' + entry.id + ')';
    this._detailBadge.textContent = item.status || scheme.label;
    this._detailBadge.style.background = scheme.badge;
    this._detailMeta.textContent =
        'Rak: ' + (item.rak || '-') +
        '  •  Jumlah Stok: ' + (typeof item.stok === 'number' ? item.stok : 0) + ' unit' +
        '  •  Status: ' + (item.status || scheme.label);

    this._detailCard.style.display = 'block';
};

WarehouseAR.prototype._renderHud = function (customNote) {
    if (!this._hudIdentity) return;

    var data = this._stockData || DEFAULT_STOCK_DATA;
    var items = Array.isArray(data.items) ? data.items : [];
    var tersedia = 0;
    var menipis = 0;
    var habis = 0;
    var totalUnit = 0;

    for (var i = 0; i < items.length; i++) {
        var key = this._resolveStatusKey(items[i]);
        if (key === 'habis') habis++;
        else if (key === 'menipis') menipis++;
        else tersedia++;
        totalUnit += Number(items[i].stok) || 0;
    }

    var kapasitas = data.kapasitas_total || items.length;
    var nama = this.namaMahasiswa || 'Nifary Yunus Rahman';
    var nim = this.nimMahasiswa || '42240208';

    this._hudIdentity.textContent = nama + ' (' + nim + ')';
    this._hudFps.textContent = 'FPS: ' + Math.round(this._fps) + ' (Min ' + Math.round(this._fpsMin) + ')';

    this._hudConn.style.color = this._isOfflineData ? '#fbbf24' : '#4ade80';
    this._hudConn.textContent =
        (data.gudang || 'Gudang Logistik') + ' | Data: ' + this._connStatus +
        (data.update_terakhir ? ' | Update: ' + data.update_terakhir : '');

    this._hudSummary.textContent =
        'Kapasitas Rak: ' + items.length + '/' + kapasitas + ' Slot (' + totalUnit + ' unit) | ' +
        'Tersedia: ' + tersedia + ' • Menipis: ' + menipis + ' • Habis: ' + habis;

    this._hudHint.textContent = customNote || this._modeNotice ||
        (this._isOrbitMode
            ? 'Mode 3D Orbit: Geser layar untuk putar, cubit/scroll zoom, tap box untuk detail.'
            : 'Mode Kamera AR: Tap box pada rak untuk lihat detail stok & status.');
};

// ============================================================================
// 6. LOOP UPDATE (FPS COUNTER, ANIMASI SELEKSI, AUTO-REFRESH) & CLEANUP
// ============================================================================

WarehouseAR.prototype.update = function (dt) {
    if (dt <= 0 || dt > 1.0) return;

    // Hitung FPS rata-rata & minimum tanpa alokasi baru
    this._deltaAvg += (dt - this._deltaAvg) * 0.1;
    this._fps = this._deltaAvg > 0 ? Math.min(120, 1.0 / this._deltaAvg) : 60;
    if (this._warmup > 0) {
        this._warmup -= dt;
        this._fpsMin = this._fps;
    } else if (this._fps < this._fpsMin) {
        this._fpsMin = this._fps;
    }

    // Animasi halus pada box yang sedang dipilih
    if (this._selectedId && this._boxMap[this._selectedId]) {
        this._pulseTime += dt * 4.5;
        var sel = this._boxMap[this._selectedId];
        var factor = 1.0 + Math.sin(this._pulseTime) * 0.05;
        sel.entity.setLocalScale(
            sel.baseScale.x * factor,
            sel.baseScale.y * factor,
            sel.baseScale.z * factor
        );
    }

    // Auto-refresh JSON berkala jika diaktifkan
    if (this.pollInterval > 0) {
        this._syncTimer += dt;
        if (this._syncTimer >= this.pollInterval) {
            this._syncTimer = 0;
            this.syncCloudJson();
        }
    }

    // Update FPS di HUD tiap 0.25 detik
    this._hudTimer += dt;
    if (this._hudTimer >= 0.25) {
        this._hudTimer = 0;
        if (this._hudFps) {
            this._hudFps.textContent = 'FPS: ' + Math.round(this._fps) + ' (Min ' + Math.round(this._fpsMin) + ')';
        }
    }
};

WarehouseAR.prototype._cleanup = function () {
    this._stopWebRtcCamera();
    document.documentElement.style.backgroundColor = '';
    document.body.style.backgroundColor = '';
    if (this._uiRoot) {
        this._uiRoot.remove();
        this._uiRoot = null;
    }
    if (this.app.mouse) {
        this.app.mouse.off(pc.EVENT_MOUSEDOWN, this._onMouseDown, this);
        this.app.mouse.off(pc.EVENT_MOUSEMOVE, this._onMouseMove, this);
        this.app.mouse.off(pc.EVENT_MOUSEUP, this._onMouseUp, this);
        this.app.mouse.off(pc.EVENT_MOUSEWHEEL, this._onMouseWheel, this);
    }
    if (this.app.touch) {
        this.app.touch.off(pc.EVENT_TOUCHSTART, this._onTouchStart, this);
        this.app.touch.off(pc.EVENT_TOUCHMOVE, this._onTouchMove, this);
        this.app.touch.off(pc.EVENT_TOUCHEND, this._onTouchEnd, this);
        this.app.touch.off(pc.EVENT_TOUCHCANCEL, this._onTouchCancel, this);
    }
    if (this._audioCtx && typeof this._audioCtx.close === 'function') {
        try { this._audioCtx.close(); } catch (e) {}
    }
};
