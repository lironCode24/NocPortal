/**
 * Room layout: create and edit a room's orientation, rows, and rack sizes.
 */
(function () {
    const ALLOWED_U = [42, 48, 52];

    // ── עזר HTML ──────────────────────────────────────────────
    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function safeAttr(value) {
        return String(value ?? '').replace(/"/g, '&quot;');
    }

    // ── הרשאות ────────────────────────────────────────────────

    DataCenterManager.prototype.isUserAdmin = function () {
        if (this.currentUser) {
            const role = this.currentUser.role;
            if (role === 'Admin' || role === 'NOC') return true;
        }
        if (this.isAdmin === true) return true;
        try {
            const cached = sessionStorage.getItem('currentUser');
            if (cached) {
                const user = JSON.parse(cached);
                if (user?.role === 'Admin' || user?.role === 'NOC') return true;
            }
        } catch (e) {}
        return false;
    };

    if (!DataCenterManager.prototype.loadCurrentUser) {
        DataCenterManager.prototype.loadCurrentUser = async function () {
            try {
                const cached = sessionStorage.getItem('currentUser');
                if (cached) {
                    this.currentUser = JSON.parse(cached);
                    return;
                }
                const response = await fetch('/Auth/Me', {
                    credentials: 'include'
                });
                if (response.ok) {
                    this.currentUser = await response.json();
                    sessionStorage.setItem(
                        'currentUser',
                        JSON.stringify(this.currentUser)
                    );
                }
            } catch (err) {
                console.warn('Could not load current user:', err);
                this.currentUser = null;
            }
        };
    }

    DataCenterManager.prototype._ensureUserLoaded = async function () {
        if (this.currentUser) return;
        try {
            await this.loadCurrentUser();
        } catch (err) {
            console.warn('RoomLayoutManager: failed to load user', err);
        }
    };

    // ── initRoomLayouts ────────────────────────────────────────
    DataCenterManager.prototype.initRoomLayouts = function () {
        this.layoutRooms = [];
        this._rackUSizeById = this._rackUSizeById || {};
        this._rackNameById  = this._rackNameById  || {};

        const addButton = document.getElementById('addDataCenterRoomButton');
        if (addButton) {
            addButton.addEventListener('click', () => {
                this.openRoomForm();
            });
        }

        // ✅ תיקון: המתן לטעינת משתמש לפני החלת נראות
        this._ensureUserLoaded().then(() => {
            this._applyAdminVisibility(addButton);
            this.refreshRoomLayouts();
        });
    };

    // ─────────────────────────────────────────────────────────────
    // תיקון #2: פונקציית עזר - המתן לטעינת משתמש
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype._ensureUserLoaded = async function () {
        if (this.currentUser) return; // כבר טעון
        try {
            await this.loadCurrentUser();
        } catch (err) {
            console.warn('RoomLayoutManager: failed to load user', err);
        }
    };

    // ─────────────────────────────────────────────────────────────
    // פונקציית עזר לנראות לפי הרשאה
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype._applyAdminVisibility = function (element) {
        if (!element) return;
        element.style.display = this.currentUser?.role == 'Admin' ? '' : 'none';
    };

    DataCenterManager.prototype.refreshRoomLayouts = async function () {
        try {
            const response = await fetch('/DataCenter/GetRoomLayouts',
                { credentials: 'include' });
            const data = await response.json();
            if (!data.success) return;
            this.layoutRooms = data.rooms || [];
            if (typeof this.syncLayoutCaches === 'function') {
                this.syncLayoutCaches(this.layoutRooms);
            } else {
                this.indexRackSizes();
            }
            this.renderCustomRoomButtons();

            // ✅ עדכן נראות כפתור הוספה אחרי טעינת נתונים
            const addButton = document.getElementById('addDataCenterRoomButton');
            // ✅ תיקון: וודא שהמשתמש טעון לפני החלת נראות
            await this._ensureUserLoaded();
            this._applyAdminVisibility(addButton);

        } catch (error) {
            console.error('Failed to load room layouts', error);
        }
    };

    DataCenterManager.prototype.rackDisplayName = function (row, rack) {
        const index    = row?.index        || 1;
        const position = rack?.positionIndex || 1;
        const generated = index >= 1 && index <= 26
            ? String.fromCharCode(64 + index) + position
            : `R${index}-${position}`;
        const label = (rack?.label || '').trim();
        if (!label || label === rack?.id ||
            /^R\d+-\d+$/.test(label) || label.length > 16) {
            return generated;
        }
        return label;
    };

    DataCenterManager.prototype.indexRackSizes = function () {
        const sizes = {};
        const names = {};
        (this.layoutRooms || []).forEach(room => {
            (room.rows || []).forEach(row => {
                (row.racks || []).forEach(rack => {
                    if (!rack.id) return;
                    sizes[rack.id] = rack.uSize || 42;
                    names[rack.id] = this.rackDisplayName(row, rack);
                });
            });
        });
        this._rackUSizeById = sizes;
        this._rackNameById  = names;
    };

    // ─────────────────────────────────────────────────────────────
    // renderCustomRoomButtons
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype.renderCustomRoomButtons = function () {
        const host = document.getElementById('customRoomButtons');
        if (!host) return;
        if (!this.layoutRooms || this.layoutRooms.length === 0) {
            host.innerHTML = '';
            return;
        }

        const isAdmin = this.currentUser?.role === 'Admin';

        host.innerHTML = this.layoutRooms.map(room => {
            const rows    = (room.rows || []).length;
            const hasImage = !!(room.imageBase64 && room.imageMimeType);

            const imgSrc = hasImage
                ? `data:${safeAttr(room.imageMimeType)};base64,${room.imageBase64}`
                : null;

            const imagePart = hasImage
                ? `<img src="${imgSrc}"
                        class="room-card-image"
                        alt="${escapeHtml(room.siteName)}"
                        style="width:100%;height:140px;object-fit:contain;
                            background:#1a1a2e;
                            border-radius:6px;margin-top:8px;display:block;">`
                : `<div style="
                        width:100%;height:140px;
                        background:linear-gradient(135deg,#1e1e3a,#2d1b4e);
                        border-radius:6px;margin-top:8px;
                        display:flex;align-items:center;justify-content:center;
                        color:#666;font-size:0.8rem;
                        border:2px dashed #444;">
                        <div style="text-align:center;">
                            <i class="fas fa-image"
                            style="font-size:2rem;display:block;
                                    margin-bottom:6px;color:#555;"></i>
                            ${isAdmin ? 'ניתן להוסיף תמונה בעריכה' : ''}
                        </div>
                    </div>`;

            const adminActionsHtml = isAdmin ? `
                <div class="room-card-actions"
                    style="display:flex;gap:4px;margin-top:4px;
                            justify-content:flex-end;">
                    <button type="button"
                            class="custom-room-edit room-action-btn"
                            data-room-id="${escapeHtml(room.id)}"
                            title="עריכת תצוגת החדר">
                        <i class="fas fa-sliders-h"></i>
                    </button>
                    <button type="button"
                            class="custom-room-delete room-action-btn"
                            data-room-id="${escapeHtml(room.id)}"
                            data-room-name="${escapeHtml(room.siteName)}"
                            title="מחק חדר"
                            style="background:#3d1515;border-color:#8b2020;">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>` : '';

            return `
            <div class="custom-room-card">
                <button type="button"
                        class="datacenter-button custom-room-open"
                        data-room-id="${escapeHtml(room.id)}"
                        style="position:relative;padding-bottom:8px;">
                    <i class="fas fa-th"></i>
                    <span>${escapeHtml(room.siteName)}</span>
                    <small>${rows} שורות</small>
                    ${imagePart}
                </button>
                ${adminActionsHtml}
            </div>`;
        }).join('');

        // ── event listeners - פתיחת חדר (כולם) ──
        host.querySelectorAll('.custom-room-open').forEach(button => {
            button.addEventListener('click', async (e) => {
                if (e.target.closest('.room-card-actions')) return;
                this.createDataCenterModal();
                this.createRackDetailsModal();
                await this.showDataCenter(
                    'layout:' + button.getAttribute('data-room-id'));
            });
        });

        // ── event listeners - עריכה/מחיקה (Admin בלבד) ──
        if (isAdmin) {
            host.querySelectorAll('.custom-room-edit').forEach(button => {
                button.addEventListener('click', (event) => {
                    event.stopPropagation();
                    this.openRoomForm(button.getAttribute('data-room-id'));
                });
            });

            host.querySelectorAll('.custom-room-delete').forEach(button => {
                button.addEventListener('click', (event) => {
                    event.stopPropagation();
                    this.confirmDeleteRoom(
                        button.getAttribute('data-room-id'),
                        button.getAttribute('data-room-name'));
                });
            });
        }
    };

    DataCenterManager.prototype.findLayoutRoom = function (roomId) {
        return (this.layoutRooms || []).find(r => r.id === roomId) || null;
    };

    DataCenterManager.prototype.readRoomForm = function () {
        return {
            siteName:     document.getElementById('roomSiteName')?.value    || '',
            orientation:  document.getElementById('roomOrientation')?.value || '',
            rowCount:     Number(document.getElementById('roomRowCount')?.value),
            defaultUSize: Number(document.getElementById('roomRackSize')?.value),
            racksPerRow:  Number(document.getElementById('roomRacksPerRow')?.value)
        };
    };

    DataCenterManager.prototype.validateRoomForm = function (values) {
        const errors = [];
        if (!values.siteName || !values.siteName.trim())
            errors.push('יש להזין שם אתר');
        if (values.orientation !== 'portrait' &&
            values.orientation !== 'landscape')
            errors.push('יש לבחור כיוון חדר');
        if (!Number.isInteger(values.rowCount) || values.rowCount <= 0)
            errors.push('מספר השורות חייב להיות גדול מ-0');
        if (!ALLOWED_U.includes(values.defaultUSize))
            errors.push('גודל ארון חייב להיות 42U, 48U או 52U');
        if (!Number.isInteger(values.racksPerRow) || values.racksPerRow <= 0)
            errors.push('מספר הארונות בשורה חייב להיות גדול מ-0');
        return errors;
    };

    DataCenterManager.prototype.projectRoomLayout = function (saved, values) {
        if (!saved) {
            const rows = [];
            for (let index = 1; index <= values.rowCount; index++) {
                const racks = [];
                for (let pos = 1; pos <= values.racksPerRow; pos++) {
                    racks.push({
                        id: `draft-${index}-${pos}`,
                        positionIndex: pos,
                        uSize: values.defaultUSize,
                        label: this.rackDisplayName({ index },
                            { positionIndex: pos })
                    });
                }
                rows.push({
                    id: `draft-row-${index}`, index,
                    racksPerRow: values.racksPerRow, racks
                });
            }
            return {
                siteName: values.siteName, orientation: values.orientation,
                defaultUSize: values.defaultUSize, rows
            };
        }

        const previousDefault = saved.defaultUSize || 42;
        let rows = (saved.rows || [])
            .map(row => ({
                id: row.id, index: row.index,
                racksPerRow: row.racksPerRow || (row.racks || []).length,
                racks: (row.racks || [])
                    .map(rack => ({
                        id: rack.id,
                        positionIndex: rack.positionIndex,
                        label: rack.label,
                        uSize: rack.uSize === previousDefault
                            ? values.defaultUSize : rack.uSize
                    }))
                    .sort((a, b) => a.positionIndex - b.positionIndex)
            }))
            .sort((a, b) => a.index - b.index);

        rows.forEach(row => {
            const targetCount =
                (this._pendingRowRacks && this._pendingRowRacks[row.id] !== undefined)
                    ? this._pendingRowRacks[row.id]
                    : (row.racksPerRow || (row.racks || []).length || values.racksPerRow);

            if (row.racks.length > targetCount)
                row.racks = row.racks.slice(0, targetCount);

            let next = row.racks.length
                ? Math.max(...row.racks.map(r => r.positionIndex)) + 1 : 1;
            while (row.racks.length < targetCount) {
                row.racks.push({
                    id: `draft-${row.index}-${next}`,
                    positionIndex: next,
                    uSize: values.defaultUSize,
                    label: this.rackDisplayName(row, { positionIndex: next })
                });
                next++;
            }
        });

        let nextIndex = rows.length
            ? Math.max(...rows.map(r => r.index)) + 1 : 1;
        while (rows.length < values.rowCount) {
            const racks = [];
            for (let p = 1; p <= values.racksPerRow; p++) {
                racks.push({
                    id: `draft-${nextIndex}-${p}`,
                    positionIndex: p,
                    uSize: values.defaultUSize,
                    label: this.rackDisplayName({ index: nextIndex },
                        { positionIndex: p })
                });
            }
            rows.push({
                id: `draft-row-${nextIndex}`,
                index: nextIndex,
                racksPerRow: values.racksPerRow,
                racks
            });
            nextIndex++;
        }
        if (rows.length > values.rowCount)
            rows = rows.slice(0, values.rowCount);

        return {
            siteName: values.siteName, orientation: values.orientation,
            defaultUSize: values.defaultUSize, rows
        };
    };

    DataCenterManager.prototype.renderRoomMap = function (
        room, editMode = false) {

        // ✅ editMode אפשרי רק אם Admin
        const canEdit = editMode && this.isUserAdmin();

        const orientation = room.orientation === 'landscape'
            ? 'landscape' : 'portrait';
        const rows = (room.rows || []).slice()
            .sort((a, b) => a.index - b.index);

        const lanes = rows.map(row => {
            const racks = (row.racks || []).slice()
                .sort((a, b) => a.positionIndex - b.positionIndex);
            const rowIndex = row.index || 1;
            const mark = rowIndex >= 1 && rowIndex <= 26
                ? String.fromCharCode(64 + rowIndex) : `R${rowIndex}`;

            const orientClass = orientation === 'portrait'
                ? 'rack-portrait' : 'rack-landscape';

            const racksHtml = racks.map(rack => {
                const name = this.rackDisplayName(row, rack);
                return `
                <div class="room clickable ${orientClass}"
                    data-rack-id="${escapeHtml(rack.id)}"
                    data-u-size="${rack.uSize || 42}"
                    title="${escapeHtml(name)} · ${rack.uSize || 42}U">
                    <span>${escapeHtml(name)}</span>
                </div>`;
            }).join('');

            // ✅ כפתורי +/- רק אם Admin ו-editMode
            const rowControlHtml = canEdit ? `
                <div class="row-racks-controls"
                     style="display:flex;align-items:center;gap:3px;
                            margin-right:6px;flex-shrink:0;">
                    <button type="button"
                            class="row-racks-minus"
                            data-row-id="${escapeHtml(row.id)}"
                            title="הסר ארון"
                            style="width:22px;height:22px;padding:0;
                                   font-size:1rem;line-height:1;
                                   background:#3d1515;border:1px solid #8b2020;
                                   color:#fff;border-radius:3px;cursor:pointer;">
                        −
                    </button>
                    <span class="row-racks-count"
                          data-row-id="${escapeHtml(row.id)}"
                          style="font-size:0.78rem;min-width:18px;
                                 text-align:center;color:#aaa;">
                        ${racks.length}
                    </span>
                    <button type="button"
                            class="row-racks-plus"
                            data-row-id="${escapeHtml(row.id)}"
                            title="הוסף ארון"
                            style="width:22px;height:22px;padding:0;
                                   font-size:1rem;line-height:1;
                                   background:#153d15;border:1px solid #208b20;
                                   color:#fff;border-radius:3px;cursor:pointer;">
                        +
                    </button>
                </div>` : '';

            return `
                <div class="custom-lane" data-row-id="${escapeHtml(row.id)}">
                    <div class="custom-lane-mark">${escapeHtml(mark)}</div>
                    ${rowControlHtml}
                    <div class="custom-lane-racks">${racksHtml}</div>
                </div>`;
        }).join('');

        return `
        <div class="floor-plan-container custom-floor-plan">
            <div class="floor-plan">
                <h2 class="title-btn">${escapeHtml(room.siteName || '')}</h2>
                <div class="building-main custom-building
                            orientation-${orientation}">
                    <div class="custom-lanes">${lanes}</div>
                </div>
            </div>
        </div>`;
    };

    DataCenterManager.prototype.updateRoomFormPreview = function () {
        if (!this.isUserAdmin()) return;

        const preview  = document.getElementById('roomLayoutPreview');
        const errorsEl = document.getElementById('roomFormErrors');
        if (!preview) return;

        const values = this.readRoomForm();
        const errors = this.validateRoomForm(values);
        if (errorsEl) {
            errorsEl.textContent   = errors.join(' · ');
            errorsEl.style.display = errors.length ? 'block' : 'none';
        }
        if (errors.length) { preview.innerHTML = ''; return; }

        const savedId   = document.getElementById('roomFormRoomId')?.value;
        const saved     = savedId ? this.findLayoutRoom(savedId) : null;
        const projected = this.projectRoomLayout(saved, values);

        this._currentProjectedRoom = projected;
        preview.innerHTML = this.renderRoomMap(projected, true);
        this._bindRowRackButtons(preview, projected);
    };

    DataCenterManager.prototype._bindRowRackButtons = function (
        container, projectedRoom) {

        container.querySelectorAll('.row-racks-minus').forEach(btn => {
            btn.addEventListener('click', () => {
                const rowId = btn.getAttribute('data-row-id');
                this._changeRowRackCount(rowId, -1, projectedRoom);
            });
        });

        container.querySelectorAll('.row-racks-plus').forEach(btn => {
            btn.addEventListener('click', () => {
                const rowId = btn.getAttribute('data-row-id');
                this._changeRowRackCount(rowId, +1, projectedRoom);
            });
        });
    };

    DataCenterManager.prototype._confirmDialog = function (title, bodyHtml) {
        return new Promise(resolve => {
            document.getElementById('roomConfirmModal')?.remove();
            const modal = document.createElement('div');
            modal.id = 'roomConfirmModal';
            modal.className = 'modal-overlay';
            modal.style.cssText = 'display:flex;z-index:100001;';
            modal.innerHTML = `
                <div class="modal-content" style="max-width:480px;width:94%;direction:rtl;">
                    <div class="modal-header">
                        <h3>${escapeHtml(title)}</h3>
                    </div>
                    <div class="modal-body" style="padding:16px;line-height:1.5;">
                        ${bodyHtml}
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn-cancel" id="roomConfirmCancel">ביטול</button>
                        <button type="button" class="btn-primary" id="roomConfirmOk"
                                style="background:#b42318;border-color:#b42318;">אישור מחיקה</button>
                    </div>
                </div>`;
            document.body.appendChild(modal);
            const finish = (ok) => {
                modal.remove();
                resolve(ok);
            };
            modal.querySelector('#roomConfirmCancel').onclick = () => finish(false);
            modal.querySelector('#roomConfirmOk').onclick = () => finish(true);
        });
    };

    DataCenterManager.prototype._countRackEquipment = async function (rackId) {
        const roomId = document.getElementById('roomFormRoomId')?.value;
        if (!roomId || !rackId || String(rackId).startsWith('draft-')) return 0;
        const dcKey = 'layout:' + roomId;
        let items = this.racksData?.[dcKey]?.[rackId];
        if (!Array.isArray(items) || items.length === 0) {
            try {
                const response = await fetch(
                    `/DataCenter/GetRackDetails?rackId=${encodeURIComponent(rackId)}` +
                    `&dataCenterType=${encodeURIComponent(dcKey)}`);
                if (response.ok) {
                    const data = await response.json();
                    items = data.rackData || [];
                    if (!this.racksData[dcKey]) this.racksData[dcKey] = {};
                    this.racksData[dcKey][rackId] = items;
                }
            } catch (e) {
                items = items || [];
            }
        }
        return Array.isArray(items) ? items.length : 0;
    };

    DataCenterManager.prototype._changeRowRackCount = async function (
        rowId, delta, projectedRoom) {

        if (!this.isUserAdmin()) return; // ✅ הגנה

        const row = (projectedRoom?.rows || []).find(r => r.id === rowId);
        if (!row) return;

        const current  = (row.racks || []).length;
        const newCount = current + delta;

        if (newCount < 1 || newCount > 30) return;

        if (delta < 0) {
            const removed = row.racks[row.racks.length - 1];
            const rackName = this.rackDisplayName(row, removed);
            const equipmentCount = await this._countRackEquipment(removed?.id);
            const impact = equipmentCount > 0
                ? `<p>בארון <strong>${escapeHtml(rackName)}</strong> מותקנים <strong>${equipmentCount}</strong> פריטי ציוד. מחיקת הארון תסיר אותו מהחדר.</p>`
                : `<p>הארון <strong>${escapeHtml(rackName)}</strong> ריק. הוא יוסר מהשורה לאחר השמירה.</p>`;
            const accepted = await this._confirmDialog(
                'מחיקת ארון מהשורה',
                `${impact}<p>מזהה ארון: ${escapeHtml(removed?.id || '')}</p>`);
            if (!accepted) return;
            row.racks = row.racks.slice(0, newCount);
            this._notify(
                equipmentCount > 0
                    ? `הארון ${rackName} סומן להסרה (${equipmentCount} פריטי ציוד). יש לשמור את החדר.`
                    : `הארון ${rackName} סומן להסרה. יש לשמור את החדר.`,
                'warning');
        } else {
            let next = row.racks.length
                ? Math.max(...row.racks.map(r => r.positionIndex)) + 1 : 1;
            row.racks.push({
                id: `draft-${row.index}-${next}`,
                positionIndex: next,
                uSize: projectedRoom.defaultUSize || 42,
                label: this.rackDisplayName(row, { positionIndex: next })
            });
        }
        row.racksPerRow = newCount;

        this._pendingRowRacks        = this._pendingRowRacks || {};
        this._pendingRowRacks[rowId] = newCount;

        const preview = document.getElementById('roomLayoutPreview');
        if (preview) {
            preview.innerHTML = this.renderRoomMap(projectedRoom, true);
            this._bindRowRackButtons(preview, projectedRoom);
        }
    };

    DataCenterManager.prototype.ensureRoomFormModal = function () {
        if (!this.isUserAdmin()) {
            console.warn('RoomLayoutManager: גישה נדחתה - נדרשת הרשאת Admin');
            return;
        }

        if (document.getElementById('roomLayoutModal')) return;

        const sites = ['פתח תקווה', 'רמת גן'];
        (this.layoutRooms || []).forEach(room => {
            if (room.siteName && !sites.includes(room.siteName))
                sites.push(room.siteName);
        });

        const modal = `
        <div id="roomLayoutModal" class="modal-overlay" style="display:none;">
            <div class="modal-content room-layout-modal">
                <div class="modal-header">
                    <h3>
                        <i class="fas fa-border-all"></i>
                        <span id="roomLayoutTitle">חדר חדש</span>
                    </h3>
                    <button type="button" class="modal-close"
                            id="roomLayoutClose">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <form id="roomLayoutForm">
                        <input type="hidden" id="roomFormRoomId" value="">

                        <div class="form-group">
                            <label class="form-label" for="roomSiteName">
                                שם אתר
                            </label>
                            <input type="text" id="roomSiteName"
                                   class="form-input" list="roomSiteNames"
                                   maxlength="80" required
                                   placeholder="שם האתר">
                            <datalist id="roomSiteNames">
                                ${sites.map(s =>
                                    `<option value="${escapeHtml(s)}"></option>`
                                ).join('')}
                            </datalist>
                        </div>

                        <div class="form-group">
                            <label class="form-label" for="roomOrientation">
                                כיוון החדר
                            </label>
                            <select id="roomOrientation"
                                    class="form-input" required>
                                <option value="">בחר כיוון</option>
                                <option value="portrait">לאורך (Portrait)</option>
                                <option value="landscape">לרוחב (Landscape)</option>
                            </select>
                        </div>

                        <div class="form-group">
                            <label class="form-label" for="roomRowCount">
                                מספר שורות
                            </label>
                            <input type="number" id="roomRowCount"
                                   class="form-input"
                                   min="1" max="40" value="2" required>
                        </div>

                        <div class="form-group">
                            <label class="form-label" for="roomRacksPerRow">
                                ארונות בשורה (ברירת מחדל)
                            </label>
                            <input type="number" id="roomRacksPerRow"
                                   class="form-input"
                                   min="1" max="30" value="4" required>
                        </div>

                        <div class="form-group">
                            <label class="form-label" for="roomRackSize">
                                גודל ארון
                            </label>
                            <select id="roomRackSize"
                                    class="form-input" required>
                                <option value="">בחר גודל</option>
                                <option value="42">42U</option>
                                <option value="48">48U</option>
                                <option value="52">52U</option>
                            </select>
                        </div>

                        <!-- ═══ תמונת חדר ═══ -->
                        <div class="form-group" id="roomImageGroup">
                            <label class="form-label">תמונת החדר</label>
                            <div id="roomImagePreview"
                                 style="margin-bottom:8px;"></div>
                            <div style="display:flex;gap:8px;
                                        align-items:center;flex-wrap:wrap;">
                                <label class="btn-secondary"
                                       for="roomImageFileInput"
                                       style="cursor:pointer;padding:6px 12px;
                                              font-size:0.85rem;">
                                    <i class="fas fa-upload"></i>
                                                                        בחר תמונה
                                </label>
                                <input type="file"
                                       id="roomImageFileInput"
                                       accept="image/jpeg,image/png,image/webp"
                                       style="display:none;">
                                <button type="button"
                                        id="roomImageRemoveBtn"
                                        style="display:none;padding:6px 12px;
                                               font-size:0.85rem;
                                               background:#3d1515;
                                               border:1px solid #8b2020;
                                               color:#fff;border-radius:4px;
                                               cursor:pointer;">
                                    <i class="fas fa-trash"></i>
                                    הסר תמונה
                                </button>
                                <span id="roomImageStatus"
                                      style="font-size:0.8rem;color:#888;">
                                </span>
                            </div>
                        </div>

                        <div id="roomFormErrors"
                             class="room-form-errors"
                             style="display:none;"></div>
                        <div id="roomFormWarning"
                             class="room-form-warning"
                             style="display:none;"></div>

                        <div id="roomLayoutPreview"
                             class="room-layout-preview"></div>
                    </form>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-primary"
                            id="roomLayoutSave">
                        <i class="fas fa-save"></i> שמור
                    </button>
                    <button type="button" class="btn-cancel"
                            id="roomLayoutCancel">ביטול</button>
                </div>
            </div>
        </div>`;
        document.body.insertAdjacentHTML('beforeend', modal);

        const refresh = () => this.updateRoomFormPreview();
        ['roomSiteName','roomOrientation','roomRowCount',
         'roomRacksPerRow','roomRackSize'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('input',  refresh);
                el.addEventListener('change', refresh);
            }
        });

        document.getElementById('roomLayoutForm')
            .addEventListener('submit', e => {
                e.preventDefault();
                this.saveRoomForm();
            });

        document.getElementById('roomLayoutSave')
            .addEventListener('click', () => this.saveRoomForm());
        document.getElementById('roomLayoutClose')
            .addEventListener('click', () => this.closeRoomForm());
        document.getElementById('roomLayoutCancel')
            .addEventListener('click', () => this.closeRoomForm());

        document.getElementById('roomImageFileInput')
            .addEventListener('change', (e) => {
                const file = e.target.files?.[0];
                if (file) this._handleRoomFormImageSelect(file);
            });

        document.getElementById('roomImageRemoveBtn')
            .addEventListener('click', () => this._removeRoomFormImage());
    };

    DataCenterManager.prototype._handleRoomFormImageSelect = function (file) {
        if (!this.isUserAdmin()) return; // ✅ הגנה

        if (file.size > 2 * 1024 * 1024) {
            this._notify('התמונה גדולה מדי – מקסימום 2MB', 'error');
            document.getElementById('roomImageFileInput').value = '';
            return;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            this._pendingRoomImage = {
                file,
                dataUrl: e.target.result,
                action: 'upload'
            };
            // ✅ תיקון #3: העבר את ה-dataUrl ואת ה-mimeType לפונקציה
            this._renderRoomFormImagePreview(e.target.result, file.type);
        };
        reader.readAsDataURL(file);
    };

    // ─────────────────────────────────────────────────────────────
    // הסרת תמונה בטופס
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype._removeRoomFormImage = function () {
        this._pendingRoomImage = { action: 'remove' };

        const previewEl = document.getElementById('roomImagePreview');
        if (previewEl) previewEl.innerHTML = '';

        const removeBtn = document.getElementById('roomImageRemoveBtn');
        if (removeBtn) removeBtn.style.display = 'none';

        const statusEl = document.getElementById('roomImageStatus');
        if (statusEl) statusEl.textContent = 'התמונה תוסר עם השמירה';

        const fileInput = document.getElementById('roomImageFileInput');
        if (fileInput) fileInput.value = '';
    };

    // ─────────────────────────────────────────────────────────────
    // תיקון #3: רינדור תצוגה מקדימה - שימוש ב-safeAttr במקום escapeHtml
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype._renderRoomFormImagePreview = function (
        src, mimeType) {

        const previewEl = document.getElementById('roomImagePreview');
        if (!previewEl) return;

        // ✅ תיקון קריטי: safeAttr על Data URL ולא escapeHtml
        // escapeHtml היה שובר את ה-Base64 string
        previewEl.innerHTML = `
            <div style="position:relative;display:inline-block;
                        max-width:100%;">
                <img src="${safeAttr(src)}"
                     alt="תצוגה מקדימה"
                     style="max-width:100%;max-height:160px;
                            border-radius:6px;
                            border:1px solid #444;
                            display:block;">
            </div>`;

        const removeBtn = document.getElementById('roomImageRemoveBtn');
        if (removeBtn) removeBtn.style.display = 'inline-block';

        const statusEl = document.getElementById('roomImageStatus');
        if (statusEl) 
            statusEl.textContent = 'תמונה חדשה – תישמר עם לחיצה על שמור';
    };

    // ─────────────────────────────────────────────────────────────
    // תיקון #4: טעינת תמונה קיימת - הוסף safeAttr על ה-src
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype._loadExistingImageToForm = function (room) {
        const previewEl = document.getElementById('roomImagePreview');
        const removeBtn = document.getElementById('roomImageRemoveBtn');
        const statusEl  = document.getElementById('roomImageStatus');

        this._pendingRoomImage = null;

        if (room && room.imageBase64 && room.imageMimeType) {
            // ✅ תיקון: safeAttr על ה-src כדי למנוע XSS
            const src = `data:${safeAttr(room.imageMimeType)};base64,${room.imageBase64}`;
            if (previewEl) {
                previewEl.innerHTML = `
                    <div style="position:relative;display:inline-block;
                                max-width:100%;">
                        <img src="${src}"
                             alt="תמונה קיימת"
                             style="max-width:100%;max-height:160px;
                                    border-radius:6px;
                                    border:1px solid #444;
                                    display:block;">
                    </div>`;
            }
            if (removeBtn) removeBtn.style.display = 'inline-block';
            if (statusEl)  statusEl.textContent    = 'תמונה קיימת';
        } else {
            if (previewEl) previewEl.innerHTML     = '';
            if (removeBtn) removeBtn.style.display = 'none';
            if (statusEl)  statusEl.textContent    = '';
        }
    };

    // ─────────────────────────────────────────────────────────────
    // openRoomForm
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype.openRoomForm = function (roomId) {
        // ✅ הגנה כפולה - בדיקה גם כאן
        if (!this.isUserAdmin()) {
            console.warn('RoomLayoutManager: גישה נדחתה - נדרשת הרשאת Admin');
            return;
        }

        this._pendingRowRacks      = {};
        this._pendingRoomImage     = null;
        this._currentProjectedRoom = null;

        this.ensureRoomFormModal();

        // ✅ בדוק שהמודל אכן נוצר (ensureRoomFormModal מחזיר מוקדם אם לא Admin)
        if (!document.getElementById('roomLayoutModal')) return;

        const room = roomId ? this.findLayoutRoom(roomId) : null;

        document.getElementById('roomLayoutTitle').textContent =
            room ? 'עריכת תצוגת חדר' : 'חדר חדש';
        document.getElementById('roomFormRoomId').value =
            room ? room.id : '';
        document.getElementById('roomSiteName').value =
            room ? room.siteName : '';
        document.getElementById('roomOrientation').value =
            room ? room.orientation : '';
        document.getElementById('roomRowCount').value =
            room ? (room.rows || []).length : 2;

        const widest = room
            ? Math.max(
                room.racksPerRow || 1,
                ...(room.rows || []).map(r => (r.racks || []).length),
                1)
            : 4;
        document.getElementById('roomRacksPerRow').value = widest;
        document.getElementById('roomRackSize').value    =
            room ? String(room.defaultUSize || 42) : '';

        this._loadExistingImageToForm(room);

        const modal  = document.getElementById('roomLayoutModal');
        const dialog = modal.querySelector('.room-layout-modal');
        const body   = modal.querySelector('.modal-body');

        modal.style.display    = 'flex';
        modal.style.overflowY  = 'auto';
        modal.style.alignItems = 'flex-start';
        modal.style.padding    = '16px 12px';

        if (dialog) {
            dialog.style.maxHeight     = 'calc(100vh - 32px)';
            dialog.style.overflow      = 'hidden';
            dialog.style.display       = 'flex';
            dialog.style.flexDirection = 'column';
            dialog.style.margin        = '0 auto';
        }
        if (body) {
            body.style.overflowY = 'auto';
            body.style.maxHeight = 'calc(100vh - 150px)';
            body.style.minHeight = '0';
        }

        this.updateRoomFormPreview();
    };

    DataCenterManager.prototype.closeRoomForm = function () {
        const modal = document.getElementById('roomLayoutModal');
        if (modal) modal.style.display = 'none';

        this._pendingRoomImage = null;

        const fileInput = document.getElementById('roomImageFileInput');
        if (fileInput) fileInput.value = '';
    };

    // ─────────────────────────────────────────────────────────────
    // saveRoomForm
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype.saveRoomForm = async function (
        confirmDestructive) {

        // ✅ תיקון #5: הגנה בשמירה עצמה
        if (!this.isUserAdmin()) {
            console.warn('RoomLayoutManager: שמירה נדחתה - נדרשת הרשאת Admin');
            return;
        }

        const values   = this.readRoomForm();
        const errors   = this.validateRoomForm(values);
        const errorsEl = document.getElementById('roomFormErrors');

        if (errors.length) {
            if (errorsEl) {
                errorsEl.textContent   = errors.join(' · ');
                errorsEl.style.display = 'block';
            }
            return;
        }

        const roomId = document.getElementById('roomFormRoomId').value;
        const isEdit = !!roomId;

        const pendingImage    = this._pendingRoomImage;
        const pendingRowRacks = { ...(this._pendingRowRacks || {}) };
        const projected = this._currentProjectedRoom;
        if (projected?.rows) {
            projected.rows.forEach(row => {
                if (row?.id && !String(row.id).startsWith('draft-row-')) {
                    pendingRowRacks[row.id] = (row.racks || []).length;
                }
            });
        }

        const payload = {
            siteName:           values.siteName.trim(),
            orientation:        values.orientation,
            rowCount:           values.rowCount,
            defaultUSize:       values.defaultUSize,
            racksPerRow:        values.racksPerRow,
            confirmDestructive: !!confirmDestructive,
            rowRacksOverride:   pendingRowRacks
        };

        this._pendingRowRacks = {};

        if (isEdit) payload.id = roomId;

        this.showGlobalLoader('שומר...');

        try {
            const response = await fetch(
                isEdit ? '/DataCenter/UpdateRoomLayout'
                       : '/DataCenter/CreateRoom',
                {
                    method:      isEdit ? 'PUT' : 'POST',
                    credentials: 'include',
                    headers:     { 'Content-Type': 'application/json' },
                    body:        JSON.stringify(payload)
                }
            );

            const data = await response.json();

            if (data.requiresConfirmation) {
                this.hideGlobalLoader();
                const accepted = await this._confirmDialog(
                    'אישור שינוי הרסני',
                    `<p>${escapeHtml(data.warning || 'השינוי ימחק נתוני ארונות.')}</p>`);
                if (accepted) return this.saveRoomForm(true);
                this._notify('השמירה בוטלה. הארונות לא נמחקו.', 'info');
                return;
            }

            if (!data.success) {
                this.hideGlobalLoader();
                const failMsg = data.error || 'השמירה נכשלה';
                if (errorsEl) {
                    errorsEl.textContent   = failMsg;
                    errorsEl.style.display = 'block';
                }
                this._notify(failMsg, 'error');
                return;
            }

            const savedRoomId = (data.room && data.room.id) || roomId;

            if (pendingImage && savedRoomId) {

                if (pendingImage.action === 'upload' && pendingImage.file) {
                    const formData = new FormData();
                    formData.append('file', pendingImage.file);

                    const imgResponse = await fetch(
                        `/DataCenter/UploadRoomImage?roomId=` +
                        encodeURIComponent(savedRoomId),
                        {
                            method:      'POST',
                            credentials: 'include',
                            body:        formData
                        }
                    );

                    const imgData = await imgResponse.json();
                    if (!imgData.success) {
                        this._notify(
                            `החדר נשמר אך התמונה נכשלה: ${imgData.error}`,
                            'warning');
                    }

                } else if (pendingImage.action === 'remove') {
                    await fetch(
                        `/DataCenter/RemoveRoomImage?roomId=` +
                        encodeURIComponent(savedRoomId),
                        {
                            method:      'DELETE',
                            credentials: 'include'
                        }
                    );
                }
            }

            await this.refreshRoomLayouts();
            if (typeof this.fetchLayoutRooms === 'function') {
                await this.fetchLayoutRooms();
            }
            this.hideGlobalLoader();
            this.closeRoomForm();
            this._notify(
                isEdit ? 'תצוגת החדר נשמרה בהצלחה' : 'האתר נוצר בהצלחה',
                'success');

            if (savedRoomId) {
                this.createRackDetailsModal();
                this.showDataCenter('layout:' + savedRoomId);
            }

        } catch (error) {
            this.hideGlobalLoader();
            if (errorsEl) {
                errorsEl.textContent   = 'שגיאה בשמירת החדר';
                errorsEl.style.display = 'block';
            }
            console.error(error);
        }
    };

    // ─────────────────────────────────────────────────────────────
    // showLayoutRoom
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype.showLayoutRoom = function (roomId) {
        const room = this.findLayoutRoom(roomId);
        this.createDataCenterModal();
        this.createRackDetailsModal();

        if (!room) {
            const container = document.getElementById('dataCenterContainer');
            if (container)
                container.innerHTML =
                    '<div class="error-message">החדר לא נמצא</div>';
            document.getElementById('dataCenterModal').style.display = 'flex';
            return;
        }

        this.currentDataCenter = 'layout:' + room.id;
        this._layoutSiteName   = room.siteName;
        if (typeof this.syncLayoutCaches === 'function' && this.layoutRooms) {
            this.syncLayoutCaches(this.layoutRooms);
        }
        if (!this.dataLoadingStatus[this.currentDataCenter]) {
            this.loadRacksData(this.currentDataCenter).catch(() => {});
        }

        const sizes = (room.rows || [])
            .flatMap(row => (row.racks || []).map(rack => rack.uSize || 42));
        this.syncFreeSpaceLimit(
            sizes.length ? Math.max(...sizes) : 42);

        const title = document.getElementById('dataCenterTitle');
        if (title) title.textContent = room.siteName;

        const container = document.getElementById('dataCenterContainer');
        container.innerHTML = this.renderRoomMap(room); // editMode=false
        this.setupRackEventListeners();

        document.getElementById('dataCenterModal').style.display = 'flex';

        requestAnimationFrame(() => {
            this.applyResponsiveScale();
            this.setupResizeObserver();
        });
    };

    DataCenterManager.prototype.syncFreeSpaceLimit = function (uSize) {
        const select = document.getElementById('freeSpaceUnitsSelect');
        if (!select) return;
        const limit   = ALLOWED_U.includes(uSize) ? uSize : 42;
        if (select.options.length === limit) return;
        const current = Number(select.value) || 1;
        select.innerHTML = Array.from({ length: limit }, (_, i) => i + 1)
            .map(n =>
                `<option value="${n}"
                    ${n === Math.min(current, limit) ? 'selected' : ''}>
                    ${n}U
                </option>`)
            .join('');
    };

    // ─────────────────────────────────────────────────────────────
    // תיקון #6: confirmDeleteRoom - הוסף בדיקת Admin
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype.confirmDeleteRoom = function (
        roomId, roomName) {

        // ✅ תיקון: הגנה Client-side גם בפונקציה עצמה
        if (!this.isUserAdmin()) {
            console.warn('RoomLayoutManager: מחיקה נדחתה - נדרשת הרשאת Admin');
            return;
        }

        if (!confirm(
            `האם למחוק את החדר "${roomName}"?\nפעולה זו אינה הפיכה.`))
            return;
        this.deleteRoom(roomId);
    };

    // ─────────────────────────────────────────────────────────────
    // תיקון #7: deleteRoom - הוסף בדיקת Admin
    // ─────────────────────────────────────────────────────────────
    DataCenterManager.prototype.deleteRoom = async function (roomId) {

        // ✅ תיקון: הגנה Client-side גם כאן
        if (!this.isUserAdmin()) {
            console.warn('RoomLayoutManager: מחיקה נדחתה - נדרשת הרשאת Admin');
            return;
        }

        try {
            const response = await fetch('/DataCenter/DeleteRoom', {
                method:      'DELETE',
                credentials: 'include',
                headers:     { 'Content-Type': 'application/json' },
                body:        JSON.stringify({ id: roomId })
            });
            const data = await response.json();

            if (!data.success) {
                this._notify(data.error || 'שגיאה במחיקת החדר', 'error');
                return;
            }

            this._notify('החדר נמחק בהצלחה', 'success');

            if (this.currentDataCenter === 'layout:' + roomId)
                this.closeDataCenterModal();

            await this.refreshRoomLayouts();

        } catch (error) {
            console.error('Error deleting room:', error);
            this._notify(`שגיאה במחיקת החדר: ${error.message}`, 'error');
        }
    };

})();
