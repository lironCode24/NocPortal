/**
 * Room layout: create and edit a room's orientation, rows, and rack sizes.
 * Extends DataCenterManager. Storage is Room → Row → Rack.
 */
(function () {
    const ALLOWED_U = [42, 48, 52];

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    DataCenterManager.prototype.initRoomLayouts = function () {
        this.layoutRooms = [];
        this._rackUSizeById = this._rackUSizeById || {};
        this._rackNameById = this._rackNameById || {};
        const addButton = document.getElementById('addDataCenterRoomButton');
        if (addButton) {
            addButton.addEventListener('click', () => this.openRoomForm());
        }
        this.refreshRoomLayouts();
    };

    DataCenterManager.prototype.refreshRoomLayouts = async function () {
        try {
            const response = await fetch('/DataCenter/GetRoomLayouts', { credentials: 'include' });
            const data = await response.json();
            if (!data.success) return;
            this.layoutRooms = data.rooms || [];
            this.indexRackSizes();
            this.renderCustomRoomButtons();
        } catch (error) {
            console.error('Failed to load room layouts', error);
        }
    };

    DataCenterManager.prototype.rackDisplayName = function (row, rack) {
        const index = row?.index || 1;
        const position = rack?.positionIndex || 1;
        const generated = index >= 1 && index <= 26
            ? String.fromCharCode(64 + index) + position
            : `R${index}-${position}`;
        const label = (rack?.label || '').trim();
        if (!label || label === rack?.id || /^R\d+-\d+$/.test(label) || label.length > 16) {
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
        this._rackNameById = names;
    };

    DataCenterManager.prototype.renderCustomRoomButtons = function () {
        const host = document.getElementById('customRoomButtons');
        if (!host) return;
        if (!this.layoutRooms || this.layoutRooms.length === 0) {
            host.innerHTML = '';
            return;
        }

        host.innerHTML = this.layoutRooms.map(room => {
            const orientation = room.orientation === 'landscape' ? 'לרוחב' : 'לאורך';
            const rows = (room.rows || []).length;
            return `
            <div class="custom-room-card">
                <button type="button" class="datacenter-button custom-room-open"
                        data-room-id="${escapeHtml(room.id)}">
                    <i class="fas fa-th"></i>
                    <span>${escapeHtml(room.siteName)}</span>
                    <small>${orientation} · ${rows} שורות</small>
                </button>
                <button type="button" class="custom-room-edit" data-room-id="${escapeHtml(room.id)}"
                        title="עריכת תצוגת החדר">
                    <i class="fas fa-sliders-h"></i>
                </button>
            </div>`;
        }).join('');

        host.querySelectorAll('.custom-room-open').forEach(button => {
            button.addEventListener('click', () => {
                this.showDataCenter('layout:' + button.getAttribute('data-room-id'));
            });
        });
        host.querySelectorAll('.custom-room-edit').forEach(button => {
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                this.openRoomForm(button.getAttribute('data-room-id'));
            });
        });
    };

    DataCenterManager.prototype.findLayoutRoom = function (roomId) {
        return (this.layoutRooms || []).find(room => room.id === roomId) || null;
    };

    DataCenterManager.prototype.readRoomForm = function () {
        return {
            siteName: document.getElementById('roomSiteName')?.value || '',
            orientation: document.getElementById('roomOrientation')?.value || '',
            rowCount: Number(document.getElementById('roomRowCount')?.value),
            defaultUSize: Number(document.getElementById('roomRackSize')?.value),
            racksPerRow: Number(document.getElementById('roomRacksPerRow')?.value)
        };
    };

    DataCenterManager.prototype.validateRoomForm = function (values) {
        const errors = [];
        if (!values.siteName || !values.siteName.trim()) {
            errors.push('יש להזין שם אתר');
        }
        if (values.orientation !== 'portrait' && values.orientation !== 'landscape') {
            errors.push('יש לבחור כיוון חדר');
        }
        if (!Number.isInteger(values.rowCount) || values.rowCount <= 0) {
            errors.push('מספר השורות חייב להיות גדול מ-0');
        }
        if (!ALLOWED_U.includes(values.defaultUSize)) {
            errors.push('גודל ארון חייב להיות 42U, 48U או 52U');
        }
        if (!Number.isInteger(values.racksPerRow) || values.racksPerRow <= 0) {
            errors.push('מספר הארונות בשורה חייב להיות גדול מ-0');
        }
        return errors;
    };

    DataCenterManager.prototype.projectRoomLayout = function (saved, values) {
        if (!saved) {
            const rows = [];
            for (let index = 1; index <= values.rowCount; index++) {
                const racks = [];
                for (let position = 1; position <= values.racksPerRow; position++) {
                    racks.push({
                        id: `draft-${index}-${position}`,
                        positionIndex: position,
                        uSize: values.defaultUSize,
                        label: this.rackDisplayName({ index }, { positionIndex: position })
                    });
                }
                rows.push({ id: `draft-row-${index}`, index, racks });
            }
            return {
                siteName: values.siteName,
                orientation: values.orientation,
                defaultUSize: values.defaultUSize,
                rows
            };
        }

        const previousDefault = saved.defaultUSize || 42;
        let rows = (saved.rows || [])
            .map(row => ({
                id: row.id,
                index: row.index,
                racks: (row.racks || [])
                    .map(rack => ({
                        id: rack.id,
                        positionIndex: rack.positionIndex,
                        label: rack.label,
                        uSize: rack.uSize === previousDefault ? values.defaultUSize : rack.uSize
                    }))
                    .sort((a, b) => a.positionIndex - b.positionIndex)
            }))
            .sort((a, b) => a.index - b.index);

        rows.forEach(row => {
            if (row.racks.length > values.racksPerRow) {
                row.racks = row.racks.slice(0, values.racksPerRow);
            }
            let next = row.racks.length
                ? Math.max(...row.racks.map(rack => rack.positionIndex)) + 1
                : 1;
            while (row.racks.length < values.racksPerRow) {
                row.racks.push({
                    id: `draft-${row.index}-${next}`,
                    positionIndex: next,
                    uSize: values.defaultUSize,
                    label: this.rackDisplayName(row, { positionIndex: next })
                });
                next++;
            }
        });

        let nextIndex = rows.length ? Math.max(...rows.map(row => row.index)) + 1 : 1;
        while (rows.length < values.rowCount) {
            const racks = [];
            for (let position = 1; position <= values.racksPerRow; position++) {
                racks.push({
                    id: `draft-${nextIndex}-${position}`,
                    positionIndex: position,
                    uSize: values.defaultUSize,
                    label: this.rackDisplayName({ index: nextIndex }, { positionIndex: position })
                });
            }
            rows.push({ id: `draft-row-${nextIndex}`, index: nextIndex, racks });
            nextIndex++;
        }
        if (rows.length > values.rowCount) {
            rows = rows.slice(0, values.rowCount);
        }

        return {
            siteName: values.siteName,
            orientation: values.orientation,
            defaultUSize: values.defaultUSize,
            rows
        };
    };

    DataCenterManager.prototype.renderRoomMap = function (room) {
        const orientation = room.orientation === 'landscape' ? 'landscape' : 'portrait';
        const rows = (room.rows || []).slice().sort((a, b) => a.index - b.index);
        const lanes = rows.map(row => {
            const racks = (row.racks || []).slice().sort((a, b) => a.positionIndex - b.positionIndex);
            const rowIndex = row.index || 1;
            const mark = rowIndex >= 1 && rowIndex <= 26
                ? String.fromCharCode(64 + rowIndex)
                : `R${rowIndex}`;
            const racksHtml = racks.map(rack => {
                const name = this.rackDisplayName(row, rack);
                return `
                <div class="room clickable"
                     data-rack-id="${escapeHtml(rack.id)}"
                     data-u-size="${rack.uSize || 42}"
                     title="${escapeHtml(name)} · ${rack.uSize || 42}U">
                    <span>${escapeHtml(name)}</span>
                </div>`;
            }).join('');
            return `
                <div class="custom-lane" data-row-id="${escapeHtml(row.id)}">
                    <div class="custom-lane-mark">${escapeHtml(mark)}</div>
                    <div class="custom-lane-racks">${racksHtml}</div>
                </div>`;
        }).join('');

        return `
        <div class="floor-plan-container custom-floor-plan">
            <div class="floor-plan">
                <h2 class="title-btn">${escapeHtml(room.siteName || '')}</h2>
                <div class="building-main custom-building orientation-${orientation}">
                    <div class="custom-lanes">${lanes}</div>
                </div>
            </div>
        </div>`;
    };

    DataCenterManager.prototype.updateRoomFormPreview = function () {
        const preview = document.getElementById('roomLayoutPreview');
        const errorsEl = document.getElementById('roomFormErrors');
        if (!preview) return;

        const values = this.readRoomForm();
        const errors = this.validateRoomForm(values);
        if (errorsEl) {
            errorsEl.textContent = errors.join(' · ');
            errorsEl.style.display = errors.length ? 'block' : 'none';
        }
        if (errors.length) {
            preview.innerHTML = '';
            return;
        }

        const savedId = document.getElementById('roomFormRoomId')?.value;
        const saved = savedId ? this.findLayoutRoom(savedId) : null;
        preview.innerHTML = this.renderRoomMap(this.projectRoomLayout(saved, values));

        const notes = [];
        if (saved && values.rowCount < (saved.rows || []).length) {
            notes.push('הפחתת שורות תמחק שורות מהסוף רק אחרי אישור.');
        }
        if (saved && values.defaultUSize < (saved.defaultUSize || 42)) {
            notes.push('הקטנת גודל הארון תחול על ארונות בגודל הסטנדרטי. ארון שגודלו הוגדר בנפרד יישמר.');
        }
        const noteEl = document.getElementById('roomFormWarning');
        if (noteEl) {
            noteEl.textContent = notes.join(' ');
            noteEl.style.display = notes.length ? 'block' : 'none';
        }
    };

    DataCenterManager.prototype.ensureRoomFormModal = function () {
        if (document.getElementById('roomLayoutModal')) return;

        const sites = ['פתח תקווה', 'רמת גן'];
        (this.layoutRooms || []).forEach(room => {
            if (room.siteName && !sites.includes(room.siteName)) sites.push(room.siteName);
        });

        const modal = `
        <div id="roomLayoutModal" class="modal-overlay" style="display:none;">
            <div class="modal-content room-layout-modal">
                <div class="modal-header">
                    <h3><i class="fas fa-border-all"></i> <span id="roomLayoutTitle">חדר חדש</span></h3>
                    <button type="button" class="modal-close" id="roomLayoutClose">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <form id="roomLayoutForm">
                        <input type="hidden" id="roomFormRoomId" value="">
                        <div class="form-group">
                            <label class="form-label" for="roomSiteName">שם אתר</label>
                            <input type="text" id="roomSiteName" class="form-input" list="roomSiteNames"
                                   maxlength="80" required placeholder="שם האתר">
                            <datalist id="roomSiteNames">
                                ${sites.map(site => `<option value="${escapeHtml(site)}"></option>`).join('')}
                            </datalist>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="roomOrientation">כיוון החדר</label>
                            <select id="roomOrientation" class="form-input" required>
                                <option value="">בחר כיוון</option>
                                <option value="portrait">לאורך (Portrait)</option>
                                <option value="landscape">לרוחב (Landscape)</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="roomRowCount">מספר שורות</label>
                            <input type="number" id="roomRowCount" class="form-input" min="1" max="40" value="2" required>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="roomRacksPerRow">ארונות בשורה</label>
                            <input type="number" id="roomRacksPerRow" class="form-input" min="1" max="30" value="4" required>
                        </div>
                        <div class="form-group">
                            <label class="form-label" for="roomRackSize">גודל ארון</label>
                            <select id="roomRackSize" class="form-input" required>
                                <option value="">בחר גודל</option>
                                <option value="42">42U</option>
                                <option value="48">48U</option>
                                <option value="52">52U</option>
                            </select>
                        </div>
                        <div id="roomFormErrors" class="room-form-errors" style="display:none;"></div>
                        <div id="roomFormWarning" class="room-form-warning" style="display:none;"></div>
                        <div id="roomLayoutPreview" class="room-layout-preview"></div>
                    </form>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-primary" id="roomLayoutSave">
                        <i class="fas fa-save"></i> שמור
                    </button>
                    <button type="button" class="btn-cancel" id="roomLayoutCancel">ביטול</button>
                </div>
            </div>
        </div>`;
        document.body.insertAdjacentHTML('beforeend', modal);

        const refresh = () => this.updateRoomFormPreview();
        ['roomSiteName', 'roomOrientation', 'roomRowCount', 'roomRacksPerRow', 'roomRackSize']
            .forEach(id => {
                document.getElementById(id).addEventListener('input', refresh);
                document.getElementById(id).addEventListener('change', refresh);
            });
        document.getElementById('roomLayoutForm').addEventListener('submit', (event) => {
            event.preventDefault();
            this.saveRoomForm();
        });
        document.getElementById('roomLayoutSave').addEventListener('click', () => this.saveRoomForm());
        document.getElementById('roomLayoutClose').addEventListener('click', () => this.closeRoomForm());
        document.getElementById('roomLayoutCancel').addEventListener('click', () => this.closeRoomForm());
    };

    DataCenterManager.prototype.openRoomForm = function (roomId) {
        this.ensureRoomFormModal();
        const room = roomId ? this.findLayoutRoom(roomId) : null;
        document.getElementById('roomLayoutTitle').textContent = room ? 'עריכת תצוגת חדר' : 'חדר חדש';
        document.getElementById('roomFormRoomId').value = room ? room.id : '';
        document.getElementById('roomSiteName').value = room ? room.siteName : '';
        document.getElementById('roomOrientation').value = room ? room.orientation : '';
        document.getElementById('roomRowCount').value = room ? (room.rows || []).length : 2;
        const widest = room
            ? Math.max(room.racksPerRow || 1, ...(room.rows || []).map(row => (row.racks || []).length), 1)
            : 4;
        document.getElementById('roomRacksPerRow').value = widest;
        document.getElementById('roomRackSize').value = room ? String(room.defaultUSize || 42) : '';
        const modal = document.getElementById('roomLayoutModal');
        const dialog = modal.querySelector('.room-layout-modal');
        const body = modal.querySelector('.modal-body');
        modal.style.display = 'flex';
        modal.style.overflowY = 'auto';
        modal.style.alignItems = 'flex-start';
        modal.style.padding = '16px 12px';
        if (dialog) {
            dialog.style.maxHeight = 'calc(100vh - 32px)';
            dialog.style.overflow = 'hidden';
            dialog.style.display = 'flex';
            dialog.style.flexDirection = 'column';
            dialog.style.margin = '0 auto';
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
    };

    DataCenterManager.prototype.saveRoomForm = async function (confirmDestructive) {
        const values = this.readRoomForm();
        const errors = this.validateRoomForm(values);
        const errorsEl = document.getElementById('roomFormErrors');
        if (errors.length) {
            if (errorsEl) {
                errorsEl.textContent = errors.join(' · ');
                errorsEl.style.display = 'block';
            }
            return;
        }

        const roomId = document.getElementById('roomFormRoomId').value;
        const isEdit = !!roomId;
        const payload = {
            siteName: values.siteName.trim(),
            orientation: values.orientation,
            rowCount: values.rowCount,
            defaultUSize: values.defaultUSize,
            racksPerRow: values.racksPerRow,
            confirmDestructive: !!confirmDestructive
        };
        if (isEdit) payload.id = roomId;

        try {
            const response = await fetch(isEdit ? '/DataCenter/UpdateRoomLayout' : '/DataCenter/CreateRoom', {
                method: isEdit ? 'PUT' : 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await response.json();
            if (data.requiresConfirmation) {
                const accepted = window.confirm(data.warning || 'השינוי ימחק נתוני ארונות. להמשיך?');
                if (accepted) return this.saveRoomForm(true);
                return;
            }
            if (!data.success) {
                if (errorsEl) {
                    errorsEl.textContent = data.error || 'השמירה נכשלה';
                    errorsEl.style.display = 'block';
                }
                return;
            }

            await this.refreshRoomLayouts();
            this.closeRoomForm();
            const savedId = data.room && data.room.id;
            if (savedId) this.showDataCenter('layout:' + savedId);
        } catch (error) {
            if (errorsEl) {
                errorsEl.textContent = 'שגיאה בשמירת החדר';
                errorsEl.style.display = 'block';
            }
            console.error(error);
        }
    };

    DataCenterManager.prototype.showLayoutRoom = function (roomId) {
        const room = this.findLayoutRoom(roomId);
        this.createDataCenterModal();
        if (!room) {
            const container = document.getElementById('dataCenterContainer');
            if (container) {
                container.innerHTML = '<div class="error-message">החדר לא נמצא</div>';
            }
            document.getElementById('dataCenterModal').style.display = 'flex';
            return;
        }

        this.currentDataCenter = 'layout:' + room.id;
        this._layoutSiteName = room.siteName;
        const sizes = (room.rows || []).flatMap(row => (row.racks || []).map(rack => rack.uSize || 42));
        this.syncFreeSpaceLimit(sizes.length ? Math.max(...sizes) : 42);

        const title = document.getElementById('dataCenterTitle');
        if (title) title.textContent = room.siteName;

        const container = document.getElementById('dataCenterContainer');
        container.innerHTML = this.renderRoomMap(room);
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
        const limit = ALLOWED_U.includes(uSize) ? uSize : 42;
        if (select.options.length === limit) return;
        const current = Number(select.value) || 1;
        select.innerHTML = Array.from({ length: limit }, (_, i) => i + 1)
            .map(n => `<option value="${n}" ${n === Math.min(current, limit) ? 'selected' : ''}>${n}U</option>`)
            .join('');
    };
})();
