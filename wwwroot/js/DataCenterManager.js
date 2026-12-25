/**
 * DataCenterManager - מנהל תצוגת חדר שרתים
 * מאפשר הצגת מפת חדר שרתים ופרטי ארונות בפופאפ
 */
class DataCenterManager {
    constructor() {
        this.searchMode = 'equipment'; // 'equipment' | 'freeSpace' | 'both'
        this.lastSearchTerm = '';
        this.lastFreeSpaceResults = [];
        this.currentRack = null;
        // הפרדת נתוני הארונות לפי חדר
        this.racksData = {
            PT: {},
            RG: {}
        };
        this.isInitialized = false;
        this.currentDataCenter = null;
        this.dataLoadingStatus = {
            PT: false,
            RG: false
        };

        // *** הוסף: נתוני משתמש נוכחי ***
        this.currentUser = null;
        this.canEdit = false;
    }

    /**
 * שליפת נתוני המשתמש + הרשאות Data Center מהשרת
 */
    async fetchCurrentUser() {
        try {
            // ─── שלב 1: שלוף משתמש נוכחי ───
            const userRes = await fetch('/Auth/Me', { credentials: 'include' });
            if (!userRes.ok) return null;
            this.currentUser = await userRes.json();

            // ─── שלב 2: שלוף הרשאות Data Center ───
            const permRes = await fetch('/DataCenter/GetMyPermissions',
                { credentials: 'include' });
            if (permRes.ok) {
                const permData = await permRes.json();
                if (permData.success) {
                    // ─── canEdit מגיע ישירות מהשרת ───
                    this._serverCanEdit = permData.canEdit ?? false;
                    this._isAdminOrNoc = permData.isAdminOrNoc ?? false;
                    this._dcPermissions = permData.permissions;
                }
            }

            return this.currentUser;
        } catch (error) {
            console.error('Error fetching current user:', error);
            return null;
        }
    }

    /**
 * בדיקה אם המשתמש הנוכחי מורשה לערוך ציוד
 * @returns {boolean}
 */
    checkEditPermission() {
        // ─── עדיפות: תשובת השרת ───
        if (this._serverCanEdit !== undefined) {
            return this._serverCanEdit;
        }

        // ─── fallback: בדיקה מקומית (אם השרת לא ענה) ───
        if (!this.currentUser) return false;
        const { role } = this.currentUser;
        return role === 'Admin' || role === 'NOC';
    }

    /**
 * פתח מודל ניהול הרשאות Data Center (Admin/NOC בלבד)
 */
    async openPermissionsModal() {
        if (!this._isAdminOrNoc) {
            this._notify('אין הרשאה לניהול הרשאות', 'error');
            return;
        }

        // ─── הסר מודל קיים ───
        document.getElementById('dcPermissionsModal')?.remove();

        // ─── הצג loading ───
        const loadingModal = document.createElement('div');
        loadingModal.id = 'dcPermissionsModal';
        loadingModal.className = 'modal-overlay';
        loadingModal.innerHTML = `
        <div class="modal-content" style="max-width:560px;width:95%">
            <div class="modal-header">
                <h3><i class="fas fa-user-shield"></i> ניהול הרשאות Data Center</h3>
                <button class="modal-close"
                        onclick="document.getElementById('dcPermissionsModal').remove()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="modal-body" style="padding:40px;text-align:center;color:#888">
                <i class="fas fa-spinner fa-spin"
                   style="font-size:1.5rem;color:#6366f1"></i>
                <p style="margin-top:12px">טוען הרשאות...</p>
            </div>
        </div>`;
        document.body.appendChild(loadingModal);
        loadingModal.style.display = 'flex';
        // ─── טען הרשאות מהשרת ───
        let perms;
        try {
            const res = await fetch('/DataCenter/GetPermissions',
                { credentials: 'include' });
            const data = await res.json();
            if (!data.success) throw new Error(data.error);
            perms = data.permissions;
        } catch (err) {
            loadingModal.remove();
            this._notify(`שגיאה בטעינת הרשאות: ${err.message}`, 'error');
            return;
        }

        // ─── טען רשימת משתמשים ───
        let allUsers = [];
        try {
            const uRes = await fetch('/Auth/GetAllUsers?scope=datacenter',
                { credentials: 'include' });
            const uData = await uRes.json();
            if (uData.success) allUsers = uData.users || [];
        } catch (err) {
            console.warn('Could not load users list:', err);
        }

        // ─── שמור state מקומי ───
        this._dcPermState = {
            editors: [...(perms.editors || [])],
            viewers: [...(perms.viewers || [])]
        };
        this._dcAllUsers = allUsers;

        // ─── בנה מודל ───
        this._renderPermissionsModal(loadingModal, perms, allUsers);
    }

    _renderPermissionsModal(modal, perms, allUsers) {
        if (!modal) return;

        const currentUsername =
            this.currentUser?.username ||
            this.currentUser?.userName ||
            '';

        const state = this._dcPermState || {
            editors: [...(perms?.editors || [])],
            viewers: [...(perms?.viewers || [])]
        };

        const userOptions = (allUsers || []).map(user => {
            const username = user.username || '';
            const displayName = user.displayName || username;

            return `
            <option value="${this._escapeHtml(username, true)}">
                ${this._escapeHtml(displayName)}
                ${displayName !== username
                    ? ` (${this._escapeHtml(username)})`
                    : ''}
            </option>
        `;
        }).join('');

        modal.innerHTML = `
        <div class="modal-content"
             style="max-width:720px;width:95%;direction:rtl;">

            <div class="modal-header">
                <h3>
                    <i class="fas fa-user-shield"
                       style="color:#6366f1;"></i>
                    ניהול הרשאות Data Center
                </h3>

                <button class="modal-close"
                        id="dcPermissionsCloseBtn">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <div class="modal-body" style="padding:20px;">

                <div style="
                    background:#f8f9fa;
                    border:1px solid #dee2e6;
                    border-radius:8px;
                    padding:12px 14px;
                    margin-bottom:18px;
                    font-size:0.9rem;
                    color:#555;
                ">
                    <i class="fas fa-info-circle"
                       style="color:#6366f1;"></i>

                    Admin ו-NOC מקבלים הרשאת ניהול אוטומטית.
                    כאן ניתן להוסיף משתמשים נוספים כעורכים
                    או כצופים.
                </div>

                <!-- Editors -->
                <div style="
                    border:1px solid #dee2e6;
                    border-radius:8px;
                    padding:16px;
                    margin-bottom:16px;
                ">
                    <div style="
                        display:flex;
                        align-items:center;
                        justify-content:space-between;
                        margin-bottom:12px;
                    ">
                        <div>
                            <strong>
                                <i class="fas fa-edit"
                                   style="color:#22c55e;"></i>
                                עורכים
                            </strong>

                            <div style="
                                font-size:0.78rem;
                                color:#888;
                                margin-top:3px;
                            ">
                                יכולים להוסיף, לערוך ולהסיר ציוד
                            </div>
                        </div>

                        <span id="dcEditorsCount"
                              style="
                                background:#dcfce7;
                                color:#166534;
                                padding:3px 9px;
                                border-radius:12px;
                                font-size:0.78rem;
                                font-weight:bold;
                              ">
                        </span>
                    </div>

                    <div style="
                        display:flex;
                        gap:8px;
                        margin-bottom:12px;
                    ">
                        <select id="dcEditorUserSelect"
                                style="
                                    flex:1;
                                    padding:8px;
                                    border:1px solid #ced4da;
                                    border-radius:5px;
                                ">
                            <option value="">בחר משתמש...</option>
                            ${userOptions}
                        </select>

                        <button id="dcAddEditorBtn"
                                class="btn-primary">
                            <i class="fas fa-plus"></i>
                            הוסף
                        </button>
                    </div>

                    <div id="dcEditorsList"></div>
                </div>
            </div>

            <div class="modal-footer">
                <button id="dcPermissionsCancelBtn"
                        class="btn-cancel">
                    <i class="fas fa-times"></i>
                    ביטול
                </button>

                <button id="dcPermissionsSaveBtn"
                        class="btn-primary">
                    <i class="fas fa-save"></i>
                    שמור הרשאות
                </button>
            </div>
        </div>
    `;

        const close = () => modal.remove();

        document.getElementById('dcPermissionsCloseBtn')
            ?.addEventListener('click', close);

        document.getElementById('dcPermissionsCancelBtn')
            ?.addEventListener('click', close);

        document.getElementById('dcAddEditorBtn')
            ?.addEventListener('click', () => {
                const select =
                    document.getElementById('dcEditorUserSelect');

                const username = select?.value?.trim();

                if (!username) {
                    this._notify('יש לבחור משתמש', 'warning');
                    return;
                }

                if (!state.editors.some(x =>
                    x.toLowerCase() === username.toLowerCase())) {

                    state.editors.push(username);
                }

                // אם הוא Editor אין צורך שיהיה Viewer
                state.viewers = state.viewers.filter(x =>
                    x.toLowerCase() !== username.toLowerCase());

                if (select) select.value = '';

                this._renderDcPermissionLists();
            });

        document.getElementById('dcAddViewerBtn')
            ?.addEventListener('click', () => {
                const select =
                    document.getElementById('dcViewerUserSelect');

                const username = select?.value?.trim();

                if (!username) {
                    this._notify('יש לבחור משתמש', 'warning');
                    return;
                }

                // Editor כבר חזק יותר מ-Viewer
                if (state.editors.some(x =>
                    x.toLowerCase() === username.toLowerCase())) {

                    this._notify(
                        'המשתמש כבר מוגדר כעורך',
                        'warning'
                    );
                    return;
                }

                if (!state.viewers.some(x =>
                    x.toLowerCase() === username.toLowerCase())) {

                    state.viewers.push(username);
                }

                if (select) select.value = '';

                this._renderDcPermissionLists();
            });

        document.getElementById('dcPermissionsSaveBtn')
            ?.addEventListener('click', () =>
                this._saveDcPermissions(modal)
            );

        this._renderDcPermissionLists();
    }

    _renderDcPermissionLists() {
        const state = this._dcPermState;

        if (!state) return;

        const findDisplayName = username => {
            const user = (this._dcAllUsers || []).find(u =>
                (u.username || '').toLowerCase() ===
                (username || '').toLowerCase()
            );

            return user?.displayName || username;
        };

        const createList = (items, type) => {
            if (!items || items.length === 0) {
                return `
                <div style="
                    color:#999;
                    text-align:center;
                    padding:14px;
                    font-size:0.85rem;
                ">
                    <i class="fas fa-user-slash"></i>
                    אין משתמשים מוגדרים
                </div>
            `;
            }

            return [...items]
                .sort((a, b) =>
                    findDisplayName(a).localeCompare(
                        findDisplayName(b),
                        'he'
                    )
                )
                .map(username => {

                    const displayName =
                        findDisplayName(username);

                    return `
                    <div style="
                        display:flex;
                        align-items:center;
                        justify-content:space-between;
                        border-bottom:1px solid #eee;
                        padding:8px 4px;
                    ">
                        <div>
                            <div style="font-weight:600;">
                                ${this._escapeHtml(displayName)}
                            </div>

                            ${displayName !== username ? `
                                <div style="
                                    color:#999;
                                    font-size:0.75rem;
                                    direction:ltr;
                                    text-align:right;
                                ">
                                    ${this._escapeHtml(username)}
                                </div>
                            ` : ''}
                        </div>

                        <button type="button"
                                class="dc-remove-permission"
                                data-type="${type}"
                                data-username="${this._escapeHtml(username, true)}"
                                style="
                                    border:none;
                                    background:#fee2e2;
                                    color:#dc2626;
                                    border-radius:5px;
                                    padding:5px 9px;
                                    cursor:pointer;
                                "
                                title="הסר הרשאה">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                `;
                }).join('');
        };

        const editorsList =
            document.getElementById('dcEditorsList');

        const viewersList =
            document.getElementById('dcViewersList');

        if (editorsList) {
            editorsList.innerHTML =
                createList(state.editors, 'editor');
        }

        if (viewersList) {
            viewersList.innerHTML =
                createList(state.viewers, 'viewer');
        }

        const editorsCount =
            document.getElementById('dcEditorsCount');

        const viewersCount =
            document.getElementById('dcViewersCount');

        if (editorsCount)
            editorsCount.textContent =
                `${state.editors.length} משתמשים`;

        if (viewersCount)
            viewersCount.textContent =
                `${state.viewers.length} משתמשים`;

        document.querySelectorAll('.dc-remove-permission')
            .forEach(button => {

                button.addEventListener('click', () => {

                    const username =
                        button.dataset.username;

                    const type =
                        button.dataset.type;

                    if (type === 'editor') {
                        state.editors =
                            state.editors.filter(x =>
                                x.toLowerCase() !==
                                username.toLowerCase()
                            );
                    }

                    if (type === 'viewer') {
                        state.viewers =
                            state.viewers.filter(x =>
                                x.toLowerCase() !==
                                username.toLowerCase()
                            );
                    }

                    this._renderDcPermissionLists();
                });
            });
    }

    async _saveDcPermissions(modal) {
        if (!this._dcPermState) return;

        const saveBtn =
            document.getElementById('dcPermissionsSaveBtn');

        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML =
                '<i class="fas fa-spinner fa-spin"></i> שומר...';
        }

        try {
            const response =
                await fetch('/DataCenter/SavePermissions', {
                    method: 'POST',
                    credentials: 'include',

                    headers: {
                        'Content-Type': 'application/json'
                    },

                    body: JSON.stringify({
                        editors:
                            this._dcPermState.editors || [],

                        viewers:
                            this._dcPermState.viewers || []
                    })
                });

            const data = await response.json();

            if (!data.success) {
                throw new Error(
                    data.error || 'שגיאה בשמירת הרשאות'
                );
            }

            this._dcPermissions = data.permissions;

            // טען שוב את ההרשאות של המשתמש הנוכחי
            await this.fetchCurrentUser();

            this.canEdit =
                this.checkEditPermission();

            this._notify(
                'הרשאות Data Center נשמרו בהצלחה',
                'success'
            );

            modal?.remove();

        } catch (error) {

            console.error(
                'Error saving Data Center permissions:',
                error
            );

            this._notify(
                `שגיאה בשמירת הרשאות: ${error.message}`,
                'error'
            );

        } finally {

            if (saveBtn && document.body.contains(saveBtn)) {
                saveBtn.disabled = false;

                saveBtn.innerHTML =
                    '<i class="fas fa-save"></i> שמור הרשאות';
            }
        }
    }

    /**
 * הצגת הודעה למשתמש - עם fallback אם NotificationManager לא זמין
 * @param {string} message - הודעה להצגה
 * @param {string} type - סוג ההודעה (success, error, info, warning)
 */
    _notify(message, type = 'info') {
        if (typeof NotificationManager !== 'undefined' && NotificationManager?.show) {
            NotificationManager.show(message, type);
            return;
        }

        let host = document.getElementById('dcToastHost');
        if (!host) {
            host = document.createElement('div');
            host.id = 'dcToastHost';
            host.style.cssText = 'position:fixed;bottom:20px;left:20px;z-index:100000;display:flex;flex-direction:column;gap:8px;max-width:420px;';
            document.body.appendChild(host);
        }
        const toast = document.createElement('div');
        const colors = {
            error:   { bg: '#7f1d1d', border: '#f87171' },
            warning: { bg: '#78350f', border: '#fbbf24' },
            success: { bg: '#14532d', border: '#4ade80' },
            info:    { bg: '#1e3a5f', border: '#60a5fa' }
        };
        const palette = colors[type] || colors.info;
        toast.style.cssText = `background:${palette.bg};border:1px solid ${palette.border};color:#fff;padding:10px 14px;border-radius:8px;font-size:0.9rem;direction:rtl;box-shadow:0 8px 24px rgba(0,0,0,.35);`;
        toast.textContent = message;
        host.appendChild(toast);
        setTimeout(() => toast.remove(), 4500);
    }

    /**
     * אתחול המנהל
    */
    async initialize() {
        if (this.isInitialized) return;

        // *** הוסף: טעינת נתוני משתמש לפני הכל ***
        await this.fetchCurrentUser();
        this.canEdit = this.checkEditPermission();
        // Create modals
        this.createDataCenterModal();
        // *** טעינת אתרים דינמיים ***
        await this.fetchLayoutRooms();
        this.createRackDetailsModal();

        // Add event listeners to buttons
        this.setupEventListeners();

        if (typeof this.initRoomLayouts === 'function') {
            this.initRoomLayouts();
        }

        // Check for changes in source files
        this.updateRefreshButton();

        // Check for changes every 5 minutes
        setInterval(() => this.updateRefreshButton(), 5 * 60 * 1000);

        // טעינה מקדימה של נתוני חדרי השרתים
        this.preloadDataCentersData();

        // התחלת רענון אוטומטי
        // this.startAutoRefresh(120);
        this.isInitialized = true;
    }

    /**
 * טעינה מקדימה של נתוני חדרי השרתים
 * @returns {Promise<boolean>} - האם הטעינה הצליחה
 */
    async preloadDataCentersData() {
        try {
            this.showGlobalLoadingIndicator();

            // טעינת נתונים במקביל לשני חדרי השרתים
            await Promise.all([
                this.loadRacksData('PT'),
                this.loadRacksData('RG')
            ]);

            return true;
        } catch (error) {
            console.error('Error preloading data centers data:', error);
            return false;
        } finally {
            this.hideGlobalLoadingIndicator();
        }
    }

    /**
     * הצגת אינדיקציית טעינה גלובלית
     */
    showGlobalLoadingIndicator() {
        // בדיקה אם כבר קיים אינדיקטור טעינה
        if (document.getElementById('globalLoadingIndicator')) return;

        const loadingHTML = `
            <div id="globalLoadingIndicator" class="global-loading-indicator">
                <div class="loading-spinner">
                    <i class="fas fa-spinner fa-spin"></i>
                    <span>טוען נתוני חדרי שרתים...</span>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', loadingHTML);
    }

    /**
     * הסרת אינדיקציית טעינה גלובלית
     */
    hideGlobalLoadingIndicator() {
        const indicator = document.getElementById('globalLoadingIndicator');
        if (indicator) {
            indicator.remove();
        }
    }

    /**
     * הוספת מאזיני אירועים לכפתורים
     */
    setupEventListeners() {
        // כפתור חדר שרתים PT
        const ptButton = document.getElementById('dataCenterPTButton');
        if (ptButton) {
            ptButton.addEventListener('click', () => this.showDataCenter('PT'));
        }

        // כפתור חדר שרתים RG
        const rgButton = document.getElementById('dataCenterRGButton');
        if (rgButton) {
            rgButton.addEventListener('click', () => this.showDataCenter('RG'));
        }
        // ניקוי חיפוש בעת סגירת המודל
        const closeButton = document.querySelector('#dataCenterModal .modal-close');
        if (closeButton) {
            closeButton.addEventListener('click', () => this.clearSearch());
        }
    }

    /**
     * טעינת אינדיקטורי תיעוד לכל הארונות הנראים במפה
     * נקרא אחרי שהמפה נטענת
     * @param {string} dataCenterType - סוג חדר השרתים
     */
    async loadAllRacksDocumentationIndicators(dataCenterType) {
        try {
            // ── שלב 1: קבל את כל מזהי הארונות הנראים במפה ──
            const rackElements = document.querySelectorAll(
                '#dataCenterContainer .room.clickable, ' +
                '#dataCenterContainer .rack.clickable'
            );

            if (rackElements.length === 0) return;

            // ── ניקוי כל הסימונים הקיימים לפני עדכון ──
            rackElements.forEach(el => {
                el.removeAttribute('data-doc-level');
                el.classList.remove('has-documentation');
                el.style.removeProperty('--rack-doc-bg');
                el.style.removeProperty('--rack-doc-border');
                el.querySelector('.rack-doc-badge')?.remove();
            });

            // ── שלב 2: שלוף נתוני תיעוד לכל הארונות מהשרת בקריאה אחת ──
            let allConnPositions  = {}; // rackId → Set<number>
            let allPowerPositions = {}; // rackId → Set<number>

            const rackIds = Array.from(rackElements)
                .map(el => el.getAttribute('data-rack-id'))
                .filter(id => !!id);

            // ── שלוף במקביל - קריאה לכל ארון ──
            // נגביל ל-10 קריאות מקביליות כדי לא להעמיס
            const BATCH_SIZE = 10;

            for (let i = 0; i < rackIds.length; i += BATCH_SIZE) {
                const batch = rackIds.slice(i, i + BATCH_SIZE);
                await Promise.allSettled(
                    batch.map(async rackId => {
                        try {
                            const [connRes, powerRes] = await Promise.all([
                                fetch(
                                    `/DataCenter/GetEquipmentWithConnections` +
                                    `?rackId=${encodeURIComponent(rackId)}` +
                                    `&dataCenterType=${dataCenterType}`
                                ),
                                fetch(
                                    `/DataCenter/GetEquipmentWithPowerFeeds` +
                                    `?rackId=${encodeURIComponent(rackId)}` +
                                    `&dataCenterType=${dataCenterType}`
                                )
                            ]);

                        if (connRes.ok) {
                            const connData = await connRes.json();
                            if (connData.success && connData.positions?.length) {
                                // סנן רק מיקומים חיוביים ותקינים
                                const validPositions = connData.positions.filter(
                                    p => p !== null && p !== undefined && p > 0
                                );
                                if (validPositions.length > 0) {
                                    allConnPositions[rackId] = new Set(validPositions);
                                }
                            }
                        }

                        if (powerRes.ok) {
                            const powerData = await powerRes.json();
                            if (powerData.success && powerData.positions?.length) {
                                // סנן רק מיקומים חיוביים ותקינים
                                const validPositions = powerData.positions.filter(
                                    p => p !== null && p !== undefined && p > 0
                                );
                                if (validPositions.length > 0) {
                                    allPowerPositions[rackId] = new Set(validPositions);
                                }
                            }
                        }               
                        } catch (err) {
                            // דלג על ארון שנכשל - לא קריטי
                            console.warn(
                                `[DocIndicators] Failed for rack ${rackId}:`,
                                err.message
                            );
                        }
                    })
                );
            }

            // ── שלב 3: עדכן את כל הארונות במפה ──
            rackIds.forEach(rackId => {
                const connPositions  = allConnPositions[rackId]  || new Set();
                const powerPositions = allPowerPositions[rackId] || new Set();
                // עדכן רק אם יש תיעוד
                if (connPositions.size > 0 || powerPositions.size > 0) {
                    this._updateRackIndicatorColor(
                        rackId, connPositions, powerPositions
                    );
                }
                // אם אין תיעוד - ודא שהארון נקי
                else {
                    const rackEl = document.querySelector(
                        `.room[data-rack-id="${CSS.escape(rackId)}"],` +
                        `.rack[data-rack-id="${CSS.escape(rackId)}"]`
                    );
                    if (rackEl) {
                        rackEl.removeAttribute('data-doc-level');
                        rackEl.classList.remove('has-documentation');
                        rackEl.style.removeProperty('--rack-doc-bg');
                        rackEl.style.removeProperty('--rack-doc-border');
                        rackEl.querySelector('.rack-doc-badge')?.remove();
                    }
                }
            });

            console.info(
                `[DocIndicators] Updated ${rackIds.length} racks in ` +
                `${dataCenterType}`
            );

            
            // ── שלב 4: טעינת badges "הושלם" - רק אם כל הציוד בארון הושלם ──
            try {
                const statusRes = await fetch(
                    `/DataCenter/GetAllCompletionStatuses` +
                    `?dataCenterType=${dataCenterType}`
                );

                if (statusRes.ok) {
                    const statusData = await statusRes.json();

                    if (statusData.success &&
                        Array.isArray(statusData.statuses)) {

                        // ── קבץ סטטוסים לפי rackId ──
                        const statusesByRack = {};
                        statusData.statuses.forEach(s => {
                            const rid = (s.RackId || s.rackId || '').trim();
                            if (!rid) return;
                            if (!statusesByRack[rid]) statusesByRack[rid] = [];
                            statusesByRack[rid].push(s);
                        });

                        // ── עבור על כל ארון ובדוק אם כל הציודים הושלמו ──
                        rackIds.forEach(rackId => {
                            const rackStatuses = statusesByRack[rackId] || [];
                            const rackData = this.racksData[dataCenterType]?.[rackId] || [];
                            const totalEquipment = rackData.length;

                            // אם אין ציוד בארון או אין סטטוסים - דלג
                            if (totalEquipment === 0 || rackStatuses.length === 0) return;

                            // ── ספור כמה ציודים הושלמו ──
                            const connCompletedCount = rackStatuses.filter(s =>
                                s.HasConnectionsCompleted ??
                                s.hasConnectionsCompleted ?? false
                            ).length;

                            const powerCompletedCount = rackStatuses.filter(s =>
                                s.HasPowerFeedsCompleted ??
                                s.hasPowerFeedsCompleted ?? false
                            ).length;

                            // ── רק אם כל הציודים הושלמו - הצג badge ──
                            const allConnDone  = connCompletedCount  >= totalEquipment;
                            const allPowerDone = powerCompletedCount >= totalEquipment;

                            if (!allConnDone && !allPowerDone) return;

                            // ── מצא את אלמנט הארון ──
                            const rackEl = document.querySelector(
                                `.room[data-rack-id="${CSS.escape(rackId)}"],` +
                                `.rack[data-rack-id="${CSS.escape(rackId)}"]`
                            );
                            if (!rackEl) return;

                            // ── הסר badge קודם ──
                            rackEl.querySelector('.rack-completion-badge')?.remove();
                            rackEl.removeAttribute('data-completion');

                            // ── וודא position: relative ──
                            if (getComputedStyle(rackEl).position === 'static') {
                                rackEl.style.position = 'relative';
                            }

                            // ── קבע צבע ──
                            let color, titleText;

                            if (allConnDone && allPowerDone) {
                                color     = '#22c55e';
                                titleText = `כל הציודים - חיבורים וחשמל הושלמו (${totalEquipment}/${totalEquipment})`;
                            } else if (allConnDone) {
                                color     = '#3b82f6';
                                titleText = `כל הציודים - חיבורים הושלמו (${totalEquipment}/${totalEquipment})`;
                            } else {
                                color     = '#f59e0b';
                                titleText = `כל הציודים - הזנות חשמל הושלמו (${totalEquipment}/${totalEquipment})`;
                            }

                            // ── צור badge ──
                            const badge = document.createElement('span');
                            badge.className = 'rack-completion-badge';
                            badge.title     = titleText;
                            badge.style.cssText = `
                                position: absolute;
                                bottom: 2px;
                                left: 2px;
                                width: 6px;
                                height: 6px;
                                min-width: 6px;
                                min-height: 6px;
                                border-radius: 50%;
                                background: ${color};
                                box-shadow: 0 0 4px ${color}99;
                                pointer-events: none;
                                z-index: 3;
                                border: 1.5px solid white;
                            `;

                            rackEl.appendChild(badge);

                            rackEl.setAttribute('data-completion',
                                allConnDone && allPowerDone ? 'both'
                                : allConnDone  ? 'connections'
                                : 'powerfeeds');
                        });

                        console.info(
                            `[CompletionBadges] Checked ${rackIds.length} racks, ` +
                            `applied badges only where ALL equipment completed`
                        );
                    }
                }
            } catch (err) {
                console.warn(
                    '[CompletionBadges] Could not load:', err.message);
            }

        } catch (error) {
            // לא קריטי - אינדיקטורים הם פיצ'ר נוחות בלבד
            console.warn('[DocIndicators] Could not load indicators:', error);
        }
    }

    /**
     * עדכון badge "הושלם" על הציוד הנוכחי בתצוגת הארון
     * נקרא אחרי שמירת סטטוס הושלם
     * @param {Object} status - { connectionsCompleted, powerFeedsCompleted }
     * @private
     */
    _updateCurrentEquipmentBadge(status) {
        if (!this.currentEquipment) return;

        // מצא את הציוד הנוכחי בתצוגת הארון לפי מיקום
        const equipmentItem = document.querySelector(
            `#rackContainer .equipment-item` +
            `[data-position="${this.currentEquipment.startPosition}"]`
        );

        if (!equipmentItem) return;

        this._addEquipmentCompletionBadge(equipmentItem, status);
    }

    /**
     * טעינת אינדיקטורי חיבורים לציוד בארון
     * מסמן ציוד לפי סוג החיבורים: חשמל, רשת, או שניהם
     * @param {string} rackId - מזהה הארון
     */
    async loadEquipmentConnectionsIndicators(rackId) {
        try {
            // ── שלב 1: שלוף ציוד עם חיבורים ──
            const connResponse = await fetch(
                `/DataCenter/GetEquipmentWithConnections` +
                `?rackId=${encodeURIComponent(rackId)}` +
                `&dataCenterType=${this.currentDataCenter}`
            );

            // ── שלב 2: שלוף ציוד עם חשמל ──
            const powerResponse = await fetch(
                `/DataCenter/GetEquipmentWithPowerFeeds` +
                `?rackId=${encodeURIComponent(rackId)}` +
                `&dataCenterType=${this.currentDataCenter}`
            );

            // מיפויים: position → bool
            const connPositions  = new Set();
            const powerPositions = new Set();

            if (connResponse.ok) {
                const connData = await connResponse.json();
                if (connData.success && connData.positions?.length) {
                    connData.positions
                        .filter(p => p !== null && p !== undefined && p > 0)
                        .forEach(p => connPositions.add(p));
                }
            }

            if (powerResponse.ok) {
                const powerData = await powerResponse.json();
                if (powerData.success && powerData.positions?.length) {
                    powerData.positions
                        .filter(p => p !== null && p !== undefined && p > 0)
                        .forEach(p => powerPositions.add(p));
                }
            }

            if (connPositions.size === 0 && powerPositions.size === 0) return;

            // ── שלב 3: עבור על פריטי הציוד ──
            const equipmentItems = document.querySelectorAll(
                '#rackContainer .equipment-item'
            );

            equipmentItems.forEach(item => {
                const startPos = parseInt(
                    item.getAttribute('data-position') || '0'
                );
                if (startPos <= 0) return;

                const hasConn  = connPositions.has(startPos);
                const hasPower = powerPositions.has(startPos);
                if (hasConn || hasPower) {
                    this._addConnectionIndicator(item, hasConn, hasPower);
                }
            });

            // ── שלב 4: עדכן צבע הארון ──
            this._updateRackIndicatorColor(
                rackId, connPositions, powerPositions
            );

        } catch (error) {
            console.warn('[Connections] Could not load indicators:', error);
        }
    }

    /**
     * הוספת אינדיקטור חיבורים לפריט ציוד
     * @param {HTMLElement} item      - אלמנט הציוד
     * @param {boolean}     hasConn  - יש חיבורי רשת
     * @param {boolean}     hasPower - יש חיבורי חשמל
     * @private
     */
    _addConnectionIndicator(item, hasConn = false, hasPower = false) {
        // מניעת כפילות
        if (item.querySelector('.connection-indicator')) return;

        const indicator = document.createElement('span');
        indicator.className = 'connection-indicator';

        // ── קביעת צבע ותווית לפי שילוב ──
        let color, title, ariaLabel;

        if (hasConn && hasPower) {
            // חיבורי רשת + חשמל → ירוק
            color      = '#22c55e';
            title      = 'לציוד זה מוגדרים חיבורי רשת והזנות חשמל';
            ariaLabel  = 'יש חיבורי רשת וחשמל';
            item.classList.add('has-connections', 'has-power', 'has-both');
        } else if (hasConn) {
            // חיבורי רשת בלבד → כחול
            color      = '#3b82f6';
            title      = 'לציוד זה מוגדרים חיבורי רשת';
            ariaLabel  = 'יש חיבורי רשת';
            item.classList.add('has-connections');
        } else {
            // חשמל בלבד → צהוב-כתום
            color      = '#f59e0b';
            title      = 'לציוד זה מוגדרות הזנות חשמל';
            ariaLabel  = 'יש הזנות חשמל';
            item.classList.add('has-power');
        }

        // ── עיצוב האינדיקטור ──
        indicator.style.cssText = `
            display: inline-block;
            width: 7px;
            height: 7px;
            border-radius: 50%;
            background: ${color};
            box-shadow: 0 0 3px ${color}88;
            flex-shrink: 0;
            margin-left: 3px;
            vertical-align: middle;
        `;
        indicator.title        = title;
        indicator.setAttribute('aria-label', ariaLabel);

        const info = item.querySelector('.equipment-info');
        if (info) {
            info.insertBefore(indicator, info.firstChild);
        } else {
            item.appendChild(indicator);
        }
    }

    /**
     * עדכון צבע הארון במפה לפי כמות הציודים עם תיעוד
     * סקאלה עדינה: ללא → אפור בהיר, חלקי → אפור-כחלחל, הכל → אפור-ירקרק
     * @param {string}  rackId         - מזהה הארון
     * @param {Set}     connPositions  - מיקומים עם חיבורי רשת
     * @param {Set}     powerPositions - מיקומים עם חשמל
     * @private
     */
    _updateRackIndicatorColor(rackId, connPositions, powerPositions) {
        const safeConn  = (connPositions  instanceof Set) 
            ? connPositions  : new Set();
        const safePower = (powerPositions instanceof Set) 
            ? powerPositions : new Set();

        const connCount = safeConn.size;
        const powCount  = safePower.size;

        const rackEl = document.querySelector(
            `.room[data-rack-id="${CSS.escape(rackId)}"],` +
            `.rack[data-rack-id="${CSS.escape(rackId)}"]`
        );
        if (!rackEl) return;

        if (connCount === 0 && powCount === 0) {
            rackEl.removeAttribute('data-doc-level');
            rackEl.classList.remove('has-documentation');
            rackEl.style.removeProperty('--rack-doc-bg');
            rackEl.style.removeProperty('--rack-doc-border');
            rackEl.querySelector('.rack-doc-badge')?.remove();
            return;
        }

        const rackData = this.racksData[this.currentDataCenter]?.[rackId] || [];
        const totalEquipment = rackData.length;

        if (totalEquipment === 0) {
            // ── תיקון: בדוק בנפרד אם יש חיבורים, חשמל, או שניהם ──
            const badgeColor = (connCount > 0 && powCount > 0) ? '#22c55e'
                            : connCount > 0 ? '#3b82f6'
                            : '#f59e0b';
            rackEl.classList.add('has-documentation');
            rackEl.setAttribute('data-doc-level', 'partial');
            this._addRackDocBadge(rackEl, badgeColor, connCount + powCount, 0);
            return;
        }

        // ── תיקון: השתמש ב-Sets הנפרדים לחיבורים ולחשמל ──
        const allHaveConn  = connCount >= totalEquipment;
        const allHavePower = powCount  >= totalEquipment;

        // ── תיקון הבאג: רק אם יש גם חיבורים וגם חשמל - full-both ──
        // אם יש רק חשמל - full-power
        // אם יש רק חיבורים - full-conn
        let bgColor, borderColor, titleSuffix, badgeColor;

        if (allHaveConn && allHavePower && connCount > 0 && powCount > 0) {
            bgColor     = 'rgba(90, 223, 156, 0.3)';
            borderColor = 'rgba(22, 163, 74, 0.3)';
            badgeColor  = '#22c55e';
            titleSuffix = `תיעוד מלא - רשת וחשמל (${totalEquipment}/${totalEquipment})`;
            rackEl.setAttribute('data-doc-level', 'full-both');

        } else if (allHaveConn && connCount > 0) {
            bgColor     = 'rgba(150, 193, 247, 0.3)';
            borderColor = 'rgba(37, 99, 235, 0.3)';
            badgeColor  = '#3b82f6';
            titleSuffix = `כל הציודים מחוברים לרשת (${connCount}/${totalEquipment})`;
            rackEl.setAttribute('data-doc-level', 'full-conn');

        } else if (allHavePower && powCount > 0) {
            bgColor     = 'rgba(234, 179, 8, 0.2)';
            borderColor = 'rgba(202, 138, 4, 0.5)';
            badgeColor  = '#eab308';
            titleSuffix = `כל הציודים מחוברים לחשמל (${powCount}/${totalEquipment})`;
            rackEl.setAttribute('data-doc-level', 'full-power');

        } else {
            // ── partial: חלקי ──
            bgColor     = 'rgba(99, 102, 241, 0.06)';
            borderColor = 'rgba(99, 102, 241, 0.15)';
            
            // ── תיקון: קבע צבע badge לפי מה שיש ──
            if (connCount > 0 && powCount > 0) {
                badgeColor = '#22c55e'; // שניהם חלקי → ירוק
            } else if (connCount > 0) {
                badgeColor = '#3b82f6'; // רק חיבורים → כחול
            } else {
                badgeColor = '#f59e0b'; // רק חשמל → צהוב
            }
            
            titleSuffix = `תיעוד חלקי | רשת: ${connCount} | חשמל: ${powCount} | סה"כ: ${totalEquipment}`;
            rackEl.setAttribute('data-doc-level', 'partial');
        }

        rackEl.style.setProperty('--rack-doc-bg',     bgColor);
        rackEl.style.setProperty('--rack-doc-border', borderColor);
        rackEl.classList.add('has-documentation');

        const cleanTitle = (rackEl.getAttribute('title') || rackId)
            .replace(/\s*\|.*$/, '');
        rackEl.setAttribute('title', `${cleanTitle} | ${titleSuffix}`);

        const docCount = new Set([...safeConn, ...safePower]).size;
        this._addRackDocBadge(rackEl, badgeColor, docCount, totalEquipment);
    }

    /**
     * הוספת badge קטן לפינת הארון במפה
     * @param {HTMLElement} rackEl    - אלמנט הארון
     * @param {string}      color     - צבע הנקודה
     * @param {number}      docCount  - כמות מתועדים
     * @param {number}      total     - סה"כ ציוד
     * @private
     */
    _addRackDocBadge(rackEl, color, docCount, total) {
        // הסרת badge ישן
        rackEl.querySelector('.rack-doc-badge')?.remove();

        // וודא שהarack יכול להכיל אלמנט מוחלט
        const currentPosition = getComputedStyle(rackEl).position;
        if (currentPosition === 'static') {
            rackEl.style.position = 'relative';
        }

        const badge = document.createElement('span');
        badge.className = 'rack-doc-badge';

        badge.style.cssText = `
        position: absolute;
        top: 2px;
        left: 2px;
        width: 4px;
        height: 4px;
        min-width: 2px;
        min-height: 2px;
        padding: 0;
        margin: 0;
        border: 0;
        border-radius: 50%;
        background: ${color};
        pointer-events: none;
        z-index: 2;
        `;
        badge.title = `${docCount} מתוך ${total} פריטים מתועדים`;

        rackEl.appendChild(badge);
    }

    /**
 * הוספת אירועי לחיצה על פריטי ציוד
 */
    setupEquipmentEventListeners() {
        const equipmentItems = document.querySelectorAll('.equipment-item');
        equipmentItems.forEach(item => {
            item.addEventListener('click', (event) => {
                // מניעת התפשטות האירוע לארון
                event.stopPropagation();

                // קבלת מזהה הציוד, הארון ומיקום ה-U
                const equipmentName = item.querySelector('.model-name').textContent;
                const rackId = this.currentRack?.id;
                const startPosition = parseInt(item.getAttribute('data-position') || item.classList.toString().match(/pos-(\d+)/)?.[1] || 0);

                if (rackId && equipmentName && startPosition > 0) {
                    this.showEquipmentConnectionsModal(equipmentName, rackId, startPosition);
                }
            });
        });
    }

    /**
     * יצירת מודל לעריכת חיבורי ציוד
     */
    createEquipmentConnectionsModal() {
        // בדיקה אם המודל כבר קיים
        if (document.getElementById('equipmentConnectionsModal')) return;

        const modalHTML = `
    <div id="equipmentConnectionsModal" class="modal-overlay">
        <div class="modal-content equipment-connections-modal">
            <div class="modal-header">
                <h3><i class="fas fa-network-wired"></i> 
                    <span id="equipmentConnectionsTitle">חיבורי ציוד</span>
                </h3>
                <button class="modal-close" 
                        onclick="dataCenterManager.closeEquipmentConnectionsModal()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="modal-body">

                <!-- ===== POWER FEEDS SECTION ===== -->
                <div id="powerFeedsSection" style="margin-bottom:16px;">
                    <div style="
                        display:flex;
                        align-items:center;
                        justify-content:space-between;
                        margin-bottom:8px;
                    ">
                       <h4 style="margin:0; font-size:0.95rem;">
                            <i class="fas fa-bolt" style="color:#f59e0b;"></i>
                            הזנות חשמל
                        </h4>
                        <button id="markPowerFeedsCompleteBtn"
                                class="btn-complete not-completed"
                                onclick="dataCenterManager.toggleCompletionStatus('powerfeeds')"
                                title="סמן את כל טבלת הזנות החשמל כהושלמה">
                            <i class="fas fa-bolt" style="color:#f59e0b;"></i>
                            סמן חשמל כהושלם
                        </button>
                        <div style="display:flex; gap:8px; align-items:center;">
                            <button id="addPowerFeedBtn"
                                    class="btn-add-connection"
                                    onclick="dataCenterManager.addPowerFeedRow()">
                                <i class="fas fa-plus"></i> הוסף הזנה
                            </button>
                        </div>
                    </div>

                    <div class="connections-table-container power-table-container">
                        <table id="powerFeedsTable" 
                            class="connections-table">
                            <thead>
                                <tr>
                                    <th>סוג שקע</th>
                                    <th>מתח (V)</th>
                                    <th>זרם</th>
                                    <th>צריכה</th>
                                    <th>PDU</th>
                                    <th>הערות</th>
                                    <th class="actions-column pf-actions-column" 
                                        style="display:none;">פעולות</th>
                                </tr>
                            </thead>
                            <tbody id="powerFeedsTableBody">
                            </tbody>
                        </table>
                    </div>
                </div>

                <hr style="border:none; border-top:1px solid #dee2e6; 
                        margin:12px 0;">

                <div style="display:flex; align-items:center;
                            justify-content:space-between; margin-bottom:8px;">
                    <h4 style="margin:0; font-size:0.95rem;">
                        <i class="fas fa-plug" style="color:#3b82f6;"></i>
                        חיבורים
                    </h4>
                    <button id="markConnectionsCompleteBtn"
                            class="btn-complete not-completed"
                            onclick="dataCenterManager.toggleCompletionStatus('connections')"
                            title="סמן את כל טבלת החיבורים כהושלמה">
                        <i class="fas fa-plug" style="color:#3b82f6;"></i>
                        סמן חיבורים כהושלם
                    </button>
                </div>

                <!-- ===== CONNECTIONS SECTION ===== -->
                <div class="connections-upload-container" style="display:none;">
                    <div class="file-upload-wrapper">
                        <label class="btn-primary" 
                            for="connectionsFileInput" 
                            class="file-upload-label">
                            <i class="fas fa-upload"></i> 
                            העלה קובץ חיבורים (Excel/CSV)
                        </label>
                        <input type="file" 
                            id="connectionsFileInput" 
                            accept=".xlsx,.xls,.csv" 
                            style="display:none;"
                            onchange="dataCenterManager
                                .handleConnectionsFileUpload(event)">
                    </div>
                </div>

                <div class="connections-table-container">
                    <table id="connectionsTable" class="connections-table">
                        <thead>
                            <tr>
                                <th>פורט</th>
                                <th>סוג</th>
                                <th>מהירות</th>
                                <th>מחובר אל</th>
                                <th>תיאור</th>
                                <th class="actions-column" 
                                    style="display:none;">פעולות</th>
                            </tr>
                        </thead>
                        <tbody id="connectionsTableBody">
                        </tbody>
                    </table>
                </div>
            </div>

            <div class="modal-footer">
                <button id="editConnectionsBtn" 
                        class="btn-primary" 
                        onclick="dataCenterManager.switchToEditMode()">
                    <i class="fas fa-edit"></i> ערוך
                </button>
                <button id="saveConnectionsBtn" 
                        class="btn-primary" 
                        style="display:none;" 
                        onclick="dataCenterManager.saveEquipmentConnections()">
                    <i class="fas fa-save"></i> שמור
                </button>
                <button id="cancelEditBtn" 
                        class="btn-cancel" 
                        style="display:none;" 
                        onclick="dataCenterManager.cancelEdit()">
                    <i class="fas fa-times"></i> בטל עריכה
                </button>
                <button id="exportConnectionsBtn"
                        class="btn-primary"
                        onclick="dataCenterManager.exportConnectionsToPrint()">
                    <i class="fas fa-print"></i> הדפס
                </button>
                <button id="exportConnectionsExcelBtn"
                        class="btn-primary"
                        style="background:#1d6f42; border-color:#1d6f42;"
                        onclick="dataCenterManager.exportConnectionsToExcel()">
                    <i class="fas fa-file-excel"></i> ייצא לאקסל
                </button>
                <button id="closeConnectionsBtn" 
                        class="btn-cancel" 
                        onclick="dataCenterManager
                            .closeEquipmentConnectionsModal()">
                    <i class="fas fa-times"></i> סגור
                </button>
            </div>
        </div>
    </div>`;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
    }

    /**
     * ייצוא חיבורים והזנות חשמל לקובץ אקסל
     */
    async exportConnectionsToExcel() {
        if (!this.currentEquipment) {
            this._notify('לא נבחר ציוד', 'error');
            return;
        }

        // ── איסוף נתוני חיבורים ──
        const connections = [];

        document.querySelectorAll('#connectionsTableBody tr.view-mode-row')
            .forEach(row => {
                const cells = row.querySelectorAll('td.view-mode-cell');

                if (cells.length >= 5) {

                const connectedText = cells[3]?.textContent || '';

                const equipmentName =
                    connectedText.match(/שם ציוד:\s*([\s\S]*?)\s*ארון:/)?.[1]?.trim() || '';

                const rackId =
                    connectedText.match(/ארון:\s*([\s\S]*?)\s*מיקום U:/)?.[1]?.trim() || '';

                const position =
                    connectedText.match(/מיקום U:\s*([\s\S]*?)\s*פורט:/)?.[1]?.trim() || '';

                const targetPort =
                    connectedText.match(/פורט:\s*([\s\S]*?)$/)?.[1]?.trim() || '';

                connections.push({
                    port: cells[0]?.textContent.trim() || '',
                    type: cells[1]?.textContent.trim() || '',
                    speed: cells[2]?.textContent.trim() || '',
                    equipmentName,
                    rackId,
                    position,
                    targetPort,
                    description: cells[4]?.textContent.trim() || ''
                });
                }
            });

        // ── איסוף הזנות חשמל ──
        const feeds = [];

        document.querySelectorAll(
            '#powerFeedsTableBody tr.pf-view-mode-row'
        ).forEach(row => {

            const cells = row.querySelectorAll('td.pf-view-mode-cell');

            if (cells.length >= 6) {
                feeds.push({
                    socketType: cells[0]?.textContent.trim() || '',
                    voltage: cells[1]?.textContent.trim() || '',
                    current: cells[2]?.textContent.trim() || '',
                    consumption: cells[3]?.textContent.trim() || '',
                    pdu: cells[4]?.textContent.trim() || '',
                    notes: cells[5]?.textContent.trim() || ''
                });
            }
        });

        if (connections.length === 0 && feeds.length === 0) {
            this._notify('אין נתונים לייצוא', 'info');
            return;
        }

        this.showGlobalLoader('מכין קובץ אקסל...');

        try {

            await this._loadScriptIfNeeded(
                '/lib/xlsx/exceljs.min.js',
                () => typeof ExcelJS !== 'undefined'
            );

            await this._loadScriptIfNeeded(
                '/lib/xlsx/FileSaver.min.js',
                () => typeof saveAs !== 'undefined'
            );

            const workbook = new ExcelJS.Workbook();

            const siteName =
                this.currentDataCenter === 'PT'
                    ? 'פתח תקווה'
                    : 'רמת גן';

            const sheetName =
                `${this.currentEquipment.name}`.substring(0, 31);

            const ws = workbook.addWorksheet(sheetName);

            // ─────────────────────────────────────
            // כותרת ראשית
            // ─────────────────────────────────────

            ws.mergeCells('A1:H1');

            const titleCell = ws.getCell('A1');

            titleCell.value =
                `תיעוד ציוד: ${this.currentEquipment.name}`;

            titleCell.font = {
                bold: true,
                size: 14,
                color: { argb: 'FF1d4ed8' }
            };

            titleCell.alignment = {
                horizontal: 'center'
            };

            // ─────────────────────────────────────
            // פרטי ציוד
            // ─────────────────────────────────────

            // ארון
            ws.mergeCells('A2:B2');
            ws.getCell('A2').value =
                `ארון: ${this.currentEquipment.rackId}`;

            // מיקום
            ws.mergeCells('C2:D2');
            ws.getCell('C2').value =
                `מיקום: U${this.currentEquipment.startPosition}`;


            // אתר
            ws.mergeCells('E2:F2');
            ws.getCell('E2').value =
                `אתר: ${siteName}`;
            // עיצוב
            ['A2', 'C2', 'E2'].forEach(cellRef => {
                const cell = ws.getCell(cellRef);

                cell.alignment = {
                    horizontal: 'center',
                    vertical: 'middle'
                };
            });

            ws.getRow(2).font = {
                italic: true,
                color: { argb: 'FF555555' }
            };

            let currentRow = 4;

            // ─────────────────────────────────────
            // הזנות חשמל
            // ─────────────────────────────────────

            if (feeds.length > 0) {

                ws.mergeCells(`A${currentRow}:F${currentRow}`);

                const pfHeader = ws.getCell(`A${currentRow}`);

                pfHeader.value = '⚡ הזנות חשמל';

                pfHeader.font = {
                    bold: true,
                    size: 12,
                    color: { argb: 'FFb45309' }
                };

                pfHeader.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: 'FFFFF7ED' }
                };

                pfHeader.alignment = {
                    horizontal: 'center',
                    vertical: 'middle'
                };

                currentRow++;

                const pfCols = [
                    'סוג שקע',
                    'מתח',
                    'זרם',
                    'צריכה',
                    'PDU',
                    'הערות'
                ];

                pfCols.forEach((col, i) => {

                    const cell = ws.getCell(currentRow, i + 1);

                    cell.value = col;

                    cell.font = {
                        bold: true,
                        color: { argb: 'FFFFFFFF' }
                    };

                    cell.fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: 'FFb45309' }
                    };

                    cell.alignment = {
                        horizontal: 'center'
                    };
                });

                currentRow++;

                feeds.forEach((f, idx) => {

                    const rowData = [
                        f.socketType,
                        f.voltage,
                        f.current,
                        f.consumption,
                        f.pdu,
                        f.notes
                    ];

                    rowData.forEach((val, i) => {

                        const cell = ws.getCell(currentRow, i + 1);

                        cell.value = val;

                        cell.fill = {
                            type: 'pattern',
                            pattern: 'solid',
                            fgColor: {
                                argb: idx % 2 === 0
                                    ? 'FFFFF7ED'
                                    : 'FFFEF3C7'
                            }
                        };

                        cell.alignment = {
                            horizontal: 'center'
                        };
                    });

                    currentRow++;
                });

                currentRow += 2;
            }

            // ─────────────────────────────────────
            // חיבורים
            // ─────────────────────────────────────

            if (connections.length > 0) {

                ws.mergeCells(`A${currentRow}:H${currentRow}`);

                const connHeader = ws.getCell(`A${currentRow}`);

                connHeader.value = '🔌 חיבורים';

                connHeader.font = {
                    bold: true,
                    size: 12,
                    color: { argb: 'FF1d4ed8' }
                };

                connHeader.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: 'FFEFF6FF' }
                };

                connHeader.alignment = {
                    horizontal: 'center',
                    vertical: 'middle'
                };

                currentRow++;

                const connCols = [
                    'פורט',
                    'סוג',
                    'מהירות',
                    'שם ציוד',
                    'ארון',
                    'מיקום',
                    'פורט יעד',
                    'תיאור'
                ];

                connCols.forEach((col, i) => {

                    const cell = ws.getCell(currentRow, i + 1);

                    cell.value = col;

                    cell.font = {
                        bold: true,
                        color: { argb: 'FFFFFFFF' }
                    };

                    cell.fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: 'FF1d4ed8' }
                    };

                    cell.alignment = {
                        horizontal: 'center'
                    };
                });

                currentRow++;

                connections.forEach((c, idx) => {

                    const rowData = [
                        c.port,
                        c.type,
                        c.speed,
                        c.equipmentName,
                        c.rackId,
                        c.position,
                        c.targetPort,
                        c.description
                    ];

                    rowData.forEach((val, i) => {

                        const cell = ws.getCell(currentRow, i + 1);

                        cell.value = val;

                        cell.fill = {
                            type: 'pattern',
                            pattern: 'solid',
                            fgColor: {
                                argb: idx % 2 === 0
                                    ? 'FFEFF6FF'
                                    : 'FFDBEAFE'
                            }
                        };
                    });

                    currentRow++;
                });
            }

            // ─────────────────────────────────────
            // רוחב עמודות
            // ─────────────────────────────────────

            ws.columns = [
                { width: 15 }, // פורט
                { width: 15 }, // סוג
                { width: 12 }, // מהירות
                { width: 35 }, // שם ציוד
                { width: 12 }, // ארון
                { width: 12 }, // מיקום
                { width: 15 }, // פורט יעד
                { width: 30 }  // תיאור
            ];

            // ─────────────────────────────────────
            // גבולות לתאים
            // ─────────────────────────────────────

            ws.eachRow((row, rIdx) => {

                if (rIdx < 3) return;

                row.eachCell(cell => {

                    if (
                        cell.value !== null &&
                        cell.value !== undefined
                    ) {
                        cell.border = {
                            top: { style: 'thin' },
                            left: { style: 'thin' },
                            bottom: { style: 'thin' },
                            right: { style: 'thin' }
                        };
                    }
                });
            });

            const fileName =
                `חיבורים - ${this.currentEquipment.name} ` +
                `(${this.currentEquipment.rackId}).xlsx`;

            const buffer =
                await workbook.xlsx.writeBuffer();

            saveAs(new Blob([buffer]), fileName);

            this.hideGlobalLoader();

            this._notify(
                'קובץ אקסל נוצר בהצלחה',
                'success'
            );

        } catch (error) {

            this.hideGlobalLoader();

            console.error(
                'Error exporting connections to Excel:',
                error
            );

            this._notify(
                `שגיאה ביצירת קובץ אקסל: ${error.message}`,
                'error'
            );
        }
    }

    /**
 * יצוא והדפסה של חיבורים והזנות חשמל
 */
    async exportConnectionsToPrint() {
        if (!this.currentEquipment) {
            this._notify('לא נבחר ציוד', 'error');
            return;
        }

        // ── איסוף נתוני חיבורים מהטבלה (מצב צפייה) ──
        const connections = [];
        document.querySelectorAll('#connectionsTableBody tr.view-mode-row')
            .forEach(row => {
                const cells = row.querySelectorAll('td.view-mode-cell');
                if (cells.length >= 5) {
                    connections.push({
                        port:        cells[0]?.textContent.trim() || '',
                        type:        cells[1]?.textContent.trim() || '',
                        speed:       cells[2]?.textContent.trim() || '',
                        connectedTo: cells[3]?.textContent.trim() || '',
                        description: cells[4]?.textContent.trim() || ''
                    });
                }
            });

        // ── איסוף הזנות חשמל ──
        const feeds = [];
        document.querySelectorAll(
            '#powerFeedsTableBody tr.pf-view-mode-row').forEach(row => {
            const cells = row.querySelectorAll('td.pf-view-mode-cell');
            if (cells.length >= 6) {
                feeds.push({
                    socketType:  cells[0]?.textContent.trim() || '',
                    voltage:     cells[1]?.textContent.trim() || '',
                    current:     cells[2]?.textContent.trim() || '',
                    consumption: cells[3]?.textContent.trim() || '',
                    pdu:         cells[4]?.textContent.trim() || '',
                    notes:       cells[5]?.textContent.trim() || ''
                });
            }
        });

        const siteName = this.getDataCenterDisplayName(this.currentDataCenter);

        const printDate = new Date().toLocaleDateString('he-IL', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });

        // ── בניית HTML להדפסה ──
        const feedsHTML = feeds.length > 0 ? `
            <h3 style="color:#b45309; border-bottom:2px solid #f59e0b;
                    padding-bottom:4px; margin-top:28px;">
                <span style="font-size:1.1rem;">⚡</span> הזנות חשמל
            </h3>
            <table>
                <thead>
                    <tr>
                        <th>סוג שקע</th>
                        <th>מתח</th>
                        <th>זרם</th>
                        <th>צריכה</th>
                        <th>PDU</th>
                        <th>הערות</th>
                    </tr>
                </thead>
                <tbody>
                    ${feeds.map(f => `
                        <tr>
                            <td>${f.socketType}</td>
                            <td>${f.voltage}</td>
                            <td>${f.current}</td>
                            <td>${f.consumption}</td>
                            <td>${f.pdu}</td>
                            <td>${f.notes}</td>
                        </tr>`).join('')}
                </tbody>
            </table>` : '';

        const connectionsHTML = connections.length > 0 ? `
            <h3 style="color:#1d4ed8; border-bottom:2px solid #3b82f6;
                    padding-bottom:4px; margin-top:28px;">
                <span style="font-size:1.1rem;">🔌</span> חיבורים
            </h3>
            <table>
                <thead>
                    <tr>
                        <th>פורט</th>
                        <th>סוג</th>
                        <th>מהירות</th>
                        <th>מחובר אל</th>
                        <th>תיאור</th>
                    </tr>
                </thead>
                <tbody>
                    ${connections.map(c => `
                        <tr>
                            <td>${c.port}</td>
                            <td>${c.type}</td>
                            <td>${c.speed}</td>
                            <td style="font-size:0.85em; 
                                    white-space:pre-wrap;">
                                ${c.connectedTo
                                    .replace(/<[^>]*>/g, '')
                                    .replace(/\s+/g, ' ')
                                    .trim()}
                            </td>
                            <td>${c.description}</td>
                        </tr>`).join('')}
                </tbody>
            </table>` : '';

        const printContent = `
    <!DOCTYPE html>
    <html dir="rtl" lang="he">
    <head>
        <meta charset="UTF-8">
        <title>תיעוד ציוד - ${this.currentEquipment.name}</title>
        <style>
            @page { size: A4; margin: 1.5cm; }
            * { box-sizing: border-box; }
            body {
                font-family: Arial, sans-serif;
                direction: rtl;
                font-size: 12px;
                color: #111;
                background: white;
            }
            .print-header {
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                border-bottom: 3px solid #1d4ed8;
                padding-bottom: 10px;
                margin-bottom: 18px;
            }
            .print-header h1 {
                margin: 0 0 4px 0;
                font-size: 1.3rem;
                color: #1d4ed8;
            }
            .print-header .meta {
                font-size: 0.82rem;
                color: #555;
                line-height: 1.6;
            }
            .print-header .date {
                font-size: 0.8rem;
                color: #777;
                text-align: left;
            }
            table {
                width: 100%;
                border-collapse: collapse;
                margin-top: 8px;
                font-size: 11px;
            }
            th {
                background: #1e40af;
                color: white;
                padding: 6px 8px;
                text-align: right;
                font-weight: 600;
            }
            tr:nth-child(even) td { background: #f0f4ff; }
            td {
                padding: 6px 8px;
                border: 1px solid #d1d5db;
                vertical-align: top;
            }
            h3 { font-size: 1rem; margin-bottom: 6px; }
            .no-data {
                color: #888;
                font-style: italic;
                padding: 12px 0;
            }
            .print-footer {
                margin-top: 30px;
                border-top: 1px solid #ccc;
                padding-top: 8px;
                font-size: 0.78rem;
                color: #888;
                display: flex;
                justify-content: space-between;
            }
            @media print {
                body { margin: 0; }
                button { display: none !important; }
            }
        </style>
    </head>
    <body>
        <div class="print-header">
            <div>
                <h1>${this.currentEquipment.name}</h1>
                <div class="meta">
                    <div>
                        <strong>ארון:</strong> 
                        ${this.currentEquipment.rackId}
                    </div>
                    <div>
                        <strong>מיקום:</strong> 
                        U${this.currentEquipment.startPosition}
                    </div>
                    <div>
                        <strong>אתר:</strong> ${siteName}
                    </div>
                </div>
            </div>
            <div class="date">
                <div>הופק: ${printDate}</div>
                <div style="margin-top:4px;">
                    ${feeds.length} הזנות חשמל | 
                    ${connections.length} חיבורים
                </div>
            </div>
        </div>

        ${feeds.length === 0 && connections.length === 0 ? `
            <div class="no-data">
                אין תיעוד חיבורים או הזנות חשמל לציוד זה.
            </div>` : ''}

        ${feedsHTML}
        ${connectionsHTML}

        <div class="print-footer">
            <span>NOC Portal - תיעוד ציוד חדר שרתים</span>
            <span>${this.currentEquipment.rackId} / 
                U${this.currentEquipment.startPosition} / 
                ${siteName}</span>
        </div>

        <script>
            window.onload = function() {
                window.print();
                setTimeout(function() { window.close(); }, 800);
            };
        <\/script>
    </body>
    </html>`;

        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            this._notify(
                'חלון הדפסה נחסם. אנא אפשר פופאפים לאתר זה.',
                'error');
            return;
        }
        printWindow.document.write(printContent);
        printWindow.document.close();
    }

    /**
 * קבלת רשימת כל הציודים הקיימים במערכת
 * @returns {Array} - מערך של אובייקטים המכילים מידע על הציודים
 */
    getAllEquipmentList() {
        const equipmentList = [];

        // עבור על כל חדרי השרתים
        for (const dcType in this.racksData) {
            // עבור על כל הארונות בחדר
            for (const rackId in this.racksData[dcType]) {
                // עבור על כל פריטי הציוד בארון
                this.racksData[dcType][rackId].forEach(item => {
                    // בדיקה אם יש שם ציוד (בדיקה עם אות גדולה או קטנה)
                    const equipmentName = item.Equipment || item.equipment || '';
                    if (equipmentName) {
                        equipmentList.push({
                            name: equipmentName,
                            rackId: rackId,
                            position: item.StartPosition || item.startPosition || 0,
                            dataCenterType: dcType
                        });
                    }
                });
            }
        }

        return equipmentList;
    }

    /**
  * מעבר למצב עריכת חיבורים
  */
    switchToEditMode() {
        // *** הוסף: בדיקת הרשאת עריכה ***
        if (!this.canEdit) {
            this._notify('אין הרשאה לעריכה', 'warning');
            return;
        }
        // הצגת עמודת פעולות בטבלת חיבורים
        const actionsCells = document.querySelectorAll('.actions-cell');
        actionsCells.forEach(cell => cell.style.display = '');
        
        const actionsCol = document.querySelector('.actions-column:not(.pf-actions-column)');
        if (actionsCol) actionsCol.style.display = '';

        // הצגת עמודת פעולות בהזנות חשמל
        const pfActionsCells = document.querySelectorAll('.pf-actions-cell');
        pfActionsCells.forEach(cell => cell.style.display = '');
        const pfActionsCol = document.querySelector('.pf-actions-column');
        if (pfActionsCol) pfActionsCol.style.display = '';

        // הצגת כפתור הוסף הזנה
        const addPFBtn = document.getElementById('addPowerFeedBtn');
        if (addPFBtn) addPFBtn.style.display = '';

        // הצגת כפתורי עריכה
        const uploadContainer = document.querySelector(
            '.connections-upload-container');
        if (uploadContainer) uploadContainer.style.display = '';
        
        const addContainer = document.querySelector(
            '.add-connection-container');
        if (addContainer) addContainer.style.display = '';
        
        document.getElementById('saveConnectionsBtn').style.display = '';
        document.getElementById('cancelEditBtn').style.display = '';
        document.getElementById('editConnectionsBtn').style.display = 'none';
        document.getElementById('exportConnectionsBtn').style.display = 'none';
        const excelBtn = document.getElementById('exportConnectionsExcelBtn');
        if (excelBtn) excelBtn.style.display = '';
        const style = document.createElement('style');
            style.id = 'instructionsPopupStyle';
            style.textContent = `
            .instructions-button {
                background-color: #17a2b8;
                color: white;
                border: none;
                border-radius: 4px;
                padding: 5px 10px;
                margin-left: 10px;
                cursor: pointer;
                display: flex;
                align-items: center;
                font-size: 13px;
                height: 30px;
                position: relative;
            }
            
            .instructions-button i {
                margin-left: 5px;
            }
            
            .instructions-button:hover {
                background-color: #138496;
            }
            
            .instructions-popup {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background-color: rgba(0, 0, 0, 0.5);
                display: flex;
                justify-content: center;
                align-items: center;
                z-index: 10001;
            }
            
            .instructions-popup-content {
                background-color: white;
                border-radius: 8px;
                box-shadow: 0 5px 15px rgba(0, 0, 0, 0.3);
                width: 90%;
                max-width: 1200px;
                max-height: 90vh;
                display: flex;
                flex-direction: column;
                animation: popup-fade-in 0.3s ease-in-out;
            }
            
            @keyframes popup-fade-in {
                from { opacity: 0; transform: translateY(-20px); }
                to { opacity: 1; transform: translateY(0); }
            }
        
            .instructions-popup-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 15px 20px;
                border-bottom: 1px solid #dee2e6;
                border-radius: 8px 8px 0 0;
            }
            
            .instructions-popup-header h4 {
                margin: 0;
                color: #0d6efd;
                display: flex;
                align-items: center;
            }
            
            .instructions-popup-header h4 i {
                margin-left: 10px;
                color: #0d6efd;
            }
            
            .instructions-popup-body {
                padding: 20px;
                overflow-y: auto;
                max-height: calc(90vh - 70px);
            }
            
            .close-instructions {
                background: none;
                border: none;
                color: #6c757d;
                cursor: pointer;
                font-size: 18px;
                padding: 5px;
                border-radius: 3px;
                display: flex;
                align-items: center;
                justify-content: center;
            }
            
            .close-instructions:hover {
                background-color: #e2e6ea;
                color: #343a40;
            }
            
            .file-format-table {
                width: 100%;
                border-collapse: collapse;
                margin: 10px 0;
            }
            
            .file-format-table th, .file-format-table td {
                border: 1px solid #dee2e6;
                padding: 8px;
                text-align: right;
            }
        
            
            .file-example {
                background-color: #f8f9fa;
                border: 1px solid #dee2e6;
                border-radius: 4px;
                padding: 10px;
                margin: 10px 0;
            }
            
            .file-example code {
                display: block;
                white-space: pre-wrap;
                word-break: break-all;
                background-color: #f1f1f1;
                padding: 8px;
                border-radius: 4px;
                font-family: monospace;
                direction: ltr;
                text-align: left;
            }
        `;
            document.head.appendChild(style);
        // ── תיקון באג: הכנסת כפתור הנחיות למקום הנכון ──
        const uploadWrapper = document.querySelector(
            '#equipmentConnectionsModal .connections-upload-container');

        if (!document.getElementById('showInstructionsBtn') && uploadWrapper) {
            const instructionsButton = document.createElement('button');
            instructionsButton.id = 'showInstructionsBtn';
            instructionsButton.className = 'instructions-button';
            instructionsButton.innerHTML = 
                '<i class="fas fa-question-circle"></i> הנחיות';
            instructionsButton.onclick = () => this.toggleInstructionsPopup();
            uploadWrapper.appendChild(instructionsButton);
        }

        if (!document.getElementById('addConnection') && uploadWrapper) {
            const addConnectionButton = document.createElement('button');
            addConnectionButton.id = 'addConnection';
            addConnectionButton.className = 'btn-add-connection';
            addConnectionButton.innerHTML = 
                '<i class="fas fa-plus"></i> הוסף חיבור חדש';
            addConnectionButton.onclick = () => this.addNewConnectionRow();
            uploadWrapper.appendChild(addConnectionButton);
        }
        

        // יצירת פופאפ הנחיות (אם לא קיים)
        if (!document.getElementById('instructionsPopup')) {
            const instructionsPopup = document.createElement('div');
            instructionsPopup.id = 'instructionsPopup';
            instructionsPopup.className = 'instructions-popup';
            instructionsPopup.style.display = 'none';
            instructionsPopup.innerHTML = `
                <div class="instructions-popup-content">
                    <div class="instructions-popup-header">
                        <h4>
                            <i class="fas fa-info-circle"></i> 
                            הנחיות לרישום חיבורים
                        </h4>
                        <button class="close-instructions" 
                                onclick="dataCenterManager
                                    .toggleInstructionsPopup()">
                            <i class="fas fa-times"></i>
                        </button>
                    </div>
                    <div class="instructions-popup-body">
                        <p>המערכת מזהה באופן אוטומטי חיבורים הפוכים.</p>
                        <h4>העלאת קובץ חיבורים (Excel/CSV):</h4>
                        <p>הקובץ צריך לכלול את העמודות הבאות:</p>
                        <table class="file-format-table">
                            <thead>
                                <tr>
                                    <th>Port</th><th>Type</th>
                                    <th>Speed</th><th>Connected To</th>
                                    <th>Description</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td>1</td><td>Optic</td><td>10G</td>
                                    <td>Server Dell (B4-6 / U-15 / PORT 2)</td>
                                    <td>תיאור</td>
                                </tr>
                            </tbody>
                        </table>
                        <p><strong>פורמט מומלץ:</strong> 
                        "שם ציוד (ארון / U-מיקום / PORT מספר)"</p>
                    </div>
                </div>`;
            document.body.appendChild(instructionsPopup);
        }

        // המרת שורות חיבורים למצב עריכה
        const rows = document.querySelectorAll(
            '#connectionsTableBody tr.view-mode-row');
        rows.forEach(row => this._convertRowToEditMode(row));

        // המרת שורות הזנות חשמל למצב עריכה
        const pfRows = document.querySelectorAll(
            '#powerFeedsTableBody tr.pf-view-mode-row');
        pfRows.forEach(row => this._convertPFRowToEditMode(row));
    }

    /**
     * המרת שורת הזנת חשמל למצב עריכה
     * @param {HTMLElement} row
     * @private
     */
    _convertPFRowToEditMode(row) {
        row.classList.remove('pf-view-mode-row');
        row.classList.add('pf-edit-mode-row');

        const cells = row.querySelectorAll('td.pf-view-mode-cell');

        // סוג שקע
        if (cells[0]) {
            const val = cells[0].textContent.trim();
            cells[0].className = 'pf-edit-mode-cell';
            cells[0].innerHTML = `
                <select class="pf-socket-type">
                    <option value="" 
                        ${!val ? 'selected' : ''}>-- בחר --</option>
                    <option value="C13" 
                        ${val === 'C13' ? 'selected' : ''}>C13</option>
                    <option value="C19" 
                        ${val === 'C19' ? 'selected' : ''}>C19</option>
                    <option value="C15" 
                        ${val === 'C15' ? 'selected' : ''}>C15</option>
                    <option value="C20" 
                        ${val === 'C20' ? 'selected' : ''}>C20</option>
                    <option value="C21" 
                        ${val === 'C21' ? 'selected' : ''}>C21</option>
                    <option value="C22" 
                        ${val === 'C22' ? 'selected' : ''}>C22</option>
                    <option value="Schuko" 
                        ${val === 'Schuko' ? 'selected' : ''}>Schuko</option>
                    <option value="סיקון חד פאזי" 
                        ${val === 'סיקון חד פאזי' ? 'selected' : ''}>סיקון חד פאזי</option>
                    <option value="סיקון תלת פאזי" 
                        ${val === 'סיקון תלת פאזי' ? 'selected' : ''}>סיקון תלת פאזי</option>
                    <option value="Other" 
                        ${val === 'Other' ? 'selected' : ''}>Other</option>
                </select>`;
        }

        // מתח
        if (cells[1]) {
            const val = cells[1].textContent.trim();
            cells[1].className = 'pf-edit-mode-cell';
            cells[1].innerHTML = `
                <select class="pf-voltage">
                    <option value="230V" 
                        ${val === '230V' || !val ? 'selected' : ''}>230V</option>
                    <option value="120V" 
                        ${val === '120V' ? 'selected' : ''}>120V</option>
                    <option value="400V" 
                        ${val === '400V' ? 'selected' : ''}>400V</option>
                </select>`;
        }

        // זרם - טקסט חופשי
        if (cells[2]) {
            const val = cells[2].textContent.trim();
            cells[2].className = 'pf-edit-mode-cell';
            cells[2].innerHTML = `
                <input type="text" 
                    class="pf-current" 
                    value="${this._escapeHtml(val)}" 
                    placeholder="לדוגמה: 10A"
                    style="width:70px;">`;
        }

        // צריכה - טקסט חופשי
        if (cells[3]) {
            const val = cells[3].textContent.trim();
            cells[3].className = 'pf-edit-mode-cell';
            cells[3].innerHTML = `
                <input type="text" 
                    class="pf-consumption" 
                    value="${this._escapeHtml(val)}" 
                    placeholder="לדוגמה: 500W"
                    style="width:70px;">`;
        }

        // PDU
        if (cells[4]) {
            const val = cells[4].textContent.trim();
            cells[4].className = 'pf-edit-mode-cell';
            cells[4].innerHTML = `
                <select class="pf-pdu">
                    <option value="" 
                        ${!val ? 'selected' : ''}>-- בחר --</option>
                    <option value="R" 
                        ${val === 'R' ? 'selected' : ''}>R (ימין)</option>
                    <option value="L" 
                        ${val === 'L' ? 'selected' : ''}>L (שמאל)</option>
                    <option value="R+L" 
                        ${val === 'R+L' ? 'selected' : ''}>R+L</option>
                </select>`;
        }

        // הערות
        if (cells[5]) {
            const val = cells[5].textContent.trim();
            cells[5].className = 'pf-edit-mode-cell';
            cells[5].innerHTML = `
                <input type="text" 
                    class="pf-notes" 
                    value="${this._escapeHtml(val)}" 
                    placeholder="הערות חופשיות">`;
        }

        // כפתור מחיקה
        const actionsCell = row.querySelector('.pf-actions-cell');
        if (actionsCell) {
            actionsCell.innerHTML = `
                <button class="btn-delete-connection" 
                        onclick="dataCenterManager.deletePowerFeedRow(this)">
                    <i class="fas fa-trash"></i>
                </button>`;
            actionsCell.style.display = '';
        }
    }

    _convertRowToEditMode(row) {
        row.classList.remove('view-mode-row');
        row.classList.add('edit-mode-row');

        const cells = row.querySelectorAll('td.view-mode-cell');

        // תא פורט - טקסט חופשי (שינוי מ-number ל-text)
        if (cells[0]) {
            const portValue = cells[0].textContent.trim();
            cells[0].className = 'edit-mode-cell';
            cells[0].innerHTML = `
                <input type="text" 
                    class="connection-port" 
                    value="${portValue}" 
                    placeholder="1 / 1-2 / SFP1">`;
        }

        // תא סוג
        if (cells[1]) {
            const typeValue = cells[1].textContent.trim();
            cells[1].className = 'edit-mode-cell';
            cells[1].innerHTML = `
                <select class="connection-type">
                    <option value="RJ45" 
                        ${typeValue==='RJ45'?'selected':''}>RJ45</option>
                    <option value="Optic" 
                        ${typeValue==='Optic'?'selected':''}>Optic</option>
                    <option value="MGMT" 
                        ${typeValue==='MGMT'?'selected':''}>MGMT</option>
                    <option value="ILO" 
                        ${typeValue==='ILO'?'selected':''}>ILO</option>
                    <option value="MPO" 
                        ${typeValue==='MPO'?'selected':''}>MPO</option>
                    <option value="MPO-3" 
                        ${typeValue==='MPO-3'?'selected':''}>MPO-3</option>
                    <option value="MPO-4" 
                        ${typeValue==='MPO-4'?'selected':''}>MPO-4</option>
                    <option value="MPO-12" 
                        ${typeValue==='MPO-12'?'selected':''}>MPO-12</option>
                    <option value="MTP" 
                        ${typeValue==='MTP'?'selected':''}>MTP</option>
                    <option value="DAC" 
                        ${typeValue==='DAC'?'selected':''}>DAC</option>
                    <option value="Other" 
                        ${typeValue==='Other'||!typeValue
                            ?'selected':''}>Other</option>
                </select>`;
        }

        // תא מהירות
        if (cells[2]) {
            const speedValue = cells[2].textContent.trim();
            cells[2].className = 'edit-mode-cell';
            cells[2].innerHTML = `
                <select class="connection-speed">
                    <option value="" ${!speedValue?'selected':''}>בחר</option>
                    <option value="1MB" 
                        ${speedValue==='1MB'?'selected':''}>1MB</option>
                    <option value="100MB" 
                        ${speedValue==='100MB'?'selected':''}>100MB</option>
                    <option value="1G" 
                        ${speedValue==='1G'?'selected':''}>1G</option>
                    <option value="10G" 
                        ${speedValue==='10G'?'selected':''}>10G</option>
                    <option value="16G" 
                        ${speedValue==='16G'?'selected':''}>16G</option>
                    <option value="25G" 
                        ${speedValue==='25G'?'selected':''}>25G</option>
                    <option value="32G" 
                        ${speedValue==='32G'?'selected':''}>32G</option>
                    <option value="40G" 
                        ${speedValue==='40G'?'selected':''}>40G</option>
                    <option value="100G" 
                        ${speedValue==='100G'?'selected':''}>100G</option>
                </select>`;
        }

        // תא "מחובר אל"
        if (cells[3]) {
            const connectionDetails = 
                cells[3].querySelectorAll('.connection-detail');
            let equipmentName = '', rackId = '', 
                position = '', port = '';

            connectionDetails.forEach(detail => {
                const text = detail.textContent.trim();
                if (text.includes('שם ציוד:'))
                    equipmentName = text.replace('שם ציוד:', '').trim();
                else if (text.includes('ארון:'))
                    rackId = text.replace('ארון:', '').trim();
                else if (text.includes('מיקום U:'))
                    position = text.replace('מיקום U:', '').trim();
                else if (text.includes('פורט:'))
                    port = text.replace('פורט:', '').trim();
            });

            if (!equipmentName) {
                const targetValue = cells[3].textContent.trim();
                const match = targetValue.match(
                    /^(.*?)\s*\(([^\/]+)\/\s*U-?(\d+)\s*\/\s*PORT\s*(\d+)\)$/i);
                if (match) {
                    equipmentName = match[1].trim();
                    rackId        = match[2].trim();
                    position      = match[3].trim();
                    port          = match[4].trim();
                } else {
                    equipmentName = targetValue;
                }
            }

            const equipmentList = this.getAllEquipmentList();
            cells[3].className = 'edit-mode-cell';
            cells[3].innerHTML = this._buildConnectionTargetHTML(
                equipmentName, rackId, position, port);

            this._setupAutocomplete(cells[3], equipmentList);
        }

        // תא תיאור
        if (cells[4]) {
            const descValue = cells[4].textContent.trim();
            cells[4].className = 'edit-mode-cell';
            cells[4].innerHTML = `
                <input type="text" 
                    class="connection-description" 
                    value="${descValue}">`;
        }

        // כפתור מחיקה
        const actionsCell = row.querySelector('.actions-cell');
        if (actionsCell) {
            actionsCell.innerHTML = `
                <button class="btn-delete-connection" 
                        onclick="dataCenterManager
                            .deleteConnectionRow(this)">
                    <i class="fas fa-trash"></i>
                </button>`;
            actionsCell.style.display = '';
        }
    }

    _setupAutocomplete(cell, equipmentList) {
        const equipmentInput = cell.querySelector('.equipment-name-input');
        const dropdown       = cell.querySelector('.autocomplete-dropdown');
        const rackInput      = cell.querySelector('.rack-id-input');
        const positionInput  = cell.querySelector('.position-input');

        if (!equipmentInput || !dropdown) return;

        // *** תיקון: הגדרת סגנון הדרופדאון כך שיופיע מעל שאר האלמנטים ***
        dropdown.style.cssText = `
            display: none;
            position: fixed;          /* ← שינוי מ-absolute ל-fixed */
            background: white;
            border: 1px solid #ced4da;
            border-radius: 4px;
            max-height: 200px;
            overflow-y: auto;
            z-index: 99999;           /* ← z-index גבוה מאוד */
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            min-width: 300px;
        `;

        equipmentInput.addEventListener('input', () => {
            const searchTerm = equipmentInput.value.toLowerCase();
            if (searchTerm.length < 2) {
                dropdown.style.display = 'none';
                return;
            }

            const filtered = equipmentList.filter(equip =>
                equip.name.toLowerCase().includes(searchTerm)
            );

            if (filtered.length > 0) {
                dropdown.innerHTML = filtered.slice(0, 10).map(equip => `
                    <div class="autocomplete-item"
                        data-name="${equip.name}"
                        data-rack="${equip.rackId}"
                        data-position="${equip.position}"
                        style="
                            padding: 8px 12px;
                            cursor: pointer;
                            border-bottom: 1px solid #f0f0f0;
                            font-size: 0.88rem;
                        "
                        onmouseover="this.style.background='#f0f4ff'"
                        onmouseout="this.style.background='white'">
                        <span class="equip-name">${equip.name}</span> |
                        <span class="equip-dataCenterType">
                            ${equip.dataCenterType}</span> |
                        <span class="equip-rack">${equip.rackId}</span> |
                        <span class="equip-position">U${equip.position}</span>
                    </div>`).join('');

                // *** תיקון: מיקום דינמי לפי מיקום שדה הקלט במסך ***
                const inputRect = equipmentInput.getBoundingClientRect();
                dropdown.style.top  = `${inputRect.bottom + 2}px`;
                dropdown.style.right = `${inputRect.left / 2 + 150}px`;
                dropdown.style.width = `${Math.max(inputRect.width, 300)}px`;
                dropdown.style.display = 'block';

                dropdown.querySelectorAll('.autocomplete-item')
                    .forEach(item => {
                        item.addEventListener('click', () => {
                            equipmentInput.value = 
                                item.getAttribute('data-name');
                            if (rackInput)
                                rackInput.value = 
                                    item.getAttribute('data-rack');
                            if (positionInput)
                                positionInput.value = 
                                    item.getAttribute('data-position');
                            dropdown.style.display = 'none';
                        });
                    });
            } else {
                dropdown.style.display = 'none';
            }
        });

        // *** תיקון: עדכון מיקום בעת גלילה ***
        document.addEventListener('scroll', () => {
            if (dropdown.style.display !== 'none') {
                const inputRect = equipmentInput.getBoundingClientRect();
                dropdown.style.top  = `${inputRect.bottom + 2}px`;
                dropdown.style.left = `${inputRect.left}px`;
            }
        }, true);

        document.addEventListener('click', (e) => {
            const container = cell.querySelector('.autocomplete-container');
            if (container && !container.contains(e.target)) {
                dropdown.style.display = 'none';
            }
        });
    }

    /**
     * הוספת שורת הזנת חשמל חדשה
     */
    addPowerFeedRow() {
        const tableBody = document.getElementById('powerFeedsTableBody');
        if (!tableBody) return;

        // הסרת שורת "אין נתונים" אם קיימת
        const emptyCell = tableBody.querySelector('.empty-cell');
        if (emptyCell) emptyCell.closest('tr').remove();

        const row = document.createElement('tr');
        row.className = 'pf-edit-mode-row';
        row.innerHTML = `
            <td class="pf-edit-mode-cell">
                <select class="pf-socket-type">
                    <option value="">-- בחר --</option>
                    <option value="C13">C13</option>
                    <option value="C19">C19</option>
                    <option value="C15">C15</option>
                    <option value="C20">C20</option>
                    <option value="C21">C21</option>
                    <option value="C22">C22</option>
                    <option value="Schuko">Schuko</option>
                    <option value="סיקון חד פאזי">סיקון חד פאזי</option>
                    <option value="סיקון תלת פאזי">סיקון תלת פאזי</option>
                    <option value="Other">Other</option>
                </select>
            </td>
            <td class="pf-edit-mode-cell">
                <select class="pf-voltage">
                    <option value="230V" selected>230V</option>
                    <option value="120V">120V</option>
                    <option value="400V">400V</option>
                </select>
            </td>
            <td class="pf-edit-mode-cell">
                <input type="text" 
                    class="pf-current" 
                    value="" 
                    placeholder="לדוגמה: 10A">
            </td>
            <td class="pf-edit-mode-cell">
                <input type="text" 
                    class="pf-consumption" 
                    value="" 
                    placeholder="לדוגמה: 500W">
            </td>
            <td class="pf-edit-mode-cell">
                <select class="pf-pdu">
                    <option value="">-- בחר --</option>
                    <option value="R">R (ימין)</option>
                    <option value="L">L (שמאל)</option>
                    <option value="R+L">R+L</option>
                </select>
            </td>
            <td class="pf-edit-mode-cell">
                <input type="text" 
                    class="pf-notes" 
                    value="" 
                    placeholder="הערות חופשיות">
            </td>
            <td class="pf-actions-cell">
                <button class="btn-delete-connection"
                        onclick="dataCenterManager.deletePowerFeedRow(this)">
                    <i class="fas fa-trash"></i>
                </button>
            </td>`;

        tableBody.appendChild(row);
    }

    /**
     * מחיקת שורת הזנת חשמל
     * @param {HTMLElement} button - כפתור המחיקה
     */
    deletePowerFeedRow(button) {
        const row = button.closest('tr');
        row.remove();

        const tableBody = document.getElementById('powerFeedsTableBody');
        if (tableBody && tableBody.children.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="7" class="empty-cell">
                        <div class="empty-message">
                            <i class="fas fa-info-circle"></i> 
                            אין הזנות חשמל מוגדרות
                        </div>
                    </td>
                </tr>`;
        }
    }

    /**
     * איסוף נתוני הזנות חשמל מהטבלה (מצב עריכה)
     * @returns {Array} - מערך של הזנות
     * @private
     */
    _collectPowerFeedsFromTable() {
        const feeds = [];
        const rows = document.querySelectorAll(
            '#powerFeedsTableBody tr.pf-edit-mode-row');

        rows.forEach(row => {
            const socketType  = row.querySelector('.pf-socket-type')?.value  || '';
            const voltage     = row.querySelector('.pf-voltage')?.value      || '';
            const current     = row.querySelector('.pf-current')?.value.trim()     || '';
            const consumption = row.querySelector('.pf-consumption')?.value.trim() || '';
            const pdu         = row.querySelector('.pf-pdu')?.value          || '';
            const notes       = row.querySelector('.pf-notes')?.value.trim() || '';

            // הוסף שורה רק אם יש לפחות סוג שקע
            if (socketType || current || consumption || pdu) {
                feeds.push({ socketType, voltage, current, consumption, pdu, notes });
            }
        });

        return feeds;
    }

    _buildConnectionTargetHTML(equipmentName='', rackId='', 
                            position='', port='') {
        return `
            <div class="connection-target-fields" 
                style="display:flex; flex-direction:row; gap:5px;">
                <div class="target-field">
                    <label>שם ציוד:</label>
                    <div class="autocomplete-container">
                        <input type="text" 
                            class="equipment-name-input" 
                            value="${equipmentName}" 
                            placeholder="הקלד לחיפוש...">
                        <div class="autocomplete-dropdown" 
                            style="display:none;"></div>
                    </div>
                </div>
                <div class="target-field">
                    <label>ארון:</label>
                    <input type="text" 
                        class="rack-id-input" 
                        value="${rackId}">
                </div>
                <div class="target-field">
                    <label>מיקום U:</label>
                    <input type="number" 
                        class="position-input" 
                        value="${position}" 
                        min="1" max="42">
                </div>
                <div class="target-field">
                    <label>פורט:</label>
                    <input type="text" 
                        class="target-port-input" 
                        value="${port || '1'}"
                        placeholder="1 / SFP1">
                </div>
            </div>`;
    }

    /**
     * הצגה או הסתרה של פופאפ ההנחיות
     */
    toggleInstructionsPopup() {
        const popup = document.getElementById('instructionsPopup');
        if (popup) {
            if (popup.style.display === 'none' || !popup.style.display) {
                popup.style.display = 'flex';
            } else {
                popup.style.display = 'none';
            }
        }
    }

    /**
  * ביטול מצב עריכה וחזרה למצב צפייה
  */
    cancelEdit() {
        const popup = document.getElementById('instructionsPopup');
        if (popup) popup.style.display = 'none';

        this.tempConnectionsData = null;

        this.showEquipmentConnectionsModal(
            this.currentEquipment.name,
            this.currentEquipment.rackId,
            this.currentEquipment.startPosition
        );
    }

    /**
  * עדכון טבלת החיבורים במצב צפייה בלבד
  * @param {Array} connections - מערך של חיבורים
  */
    updateConnectionsTable(connections) {
        const tableBody = document.getElementById('connectionsTableBody');
        tableBody.innerHTML = '';

        if (connections.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="6" class="empty-cell">
                        <div class="empty-message">
                            <i class="fas fa-info-circle"></i> 
                            אין חיבורים מוגדרים לציוד זה
                        </div>
                    </td>
                </tr>`;
            return;
        }

        connections.forEach(connection => {
            const row = document.createElement('tr');
            row.className = 'view-mode-row';

            let equipmentName = '', rackId = '', position = '', port = '';

            const match = connection.connectedTo?.match(
                /^(.*?)\s*\(([^\/]+)\/\s*U-?(\d+)\s*\/\s*PORT\s*(\S+)\)$/i);

            if (match) {
                equipmentName = match[1].trim();
                rackId        = match[2].trim();
                position      = match[3].trim();
                port          = match[4].trim();
            } else {
                equipmentName = connection.connectedTo || '';
            }

            const connectedToDisplay = `
                <div class="connection-details">
                    <div class="connection-detail">
                        <strong>שם ציוד:</strong> 
                        ${this._escapeHtml(equipmentName)}
                    </div>
                    ${rackId ? `
                        <div class="connection-detail">
                            <strong>ארון:</strong> 
                            ${this._escapeHtml(rackId)}
                        </div>` : ''}
                    ${position ? `
                        <div class="connection-detail">
                            <strong>מיקום U:</strong> 
                            ${this._escapeHtml(position)}
                        </div>` : ''}
                    ${port ? `
                        <div class="connection-detail">
                            <strong>פורט:</strong> 
                            ${this._escapeHtml(port)}
                        </div>` : ''}
                </div>`;

            // port מוצג כטקסט (לא רק מספר)
            row.innerHTML = `
                <td class="view-mode-cell">
                    ${this._escapeHtml(String(connection.port || ''))}</td>
                <td class="view-mode-cell">
                    ${this._escapeHtml(connection.type || '')}</td>
                <td class="view-mode-cell">
                    ${this._escapeHtml(connection.speed || '')}</td>
                <td class="view-mode-cell">${connectedToDisplay}</td>
                <td class="view-mode-cell">
                    ${this._escapeHtml(connection.description || '')}</td>
                <td class="actions-cell" style="display:none;"></td>`;

            tableBody.appendChild(row);
        });
    }

    /**
 * הצגת מודל חיבורי ציוד
 * @param {string} equipmentName - שם הציוד
 * @param {string} rackId - מזהה הארון
 */
    async showEquipmentConnectionsModal(equipmentName, rackId, startPosition) {
        this.createEquipmentConnectionsModal();

        document.getElementById('equipmentConnectionsTitle').textContent =
            `חיבורי ${equipmentName} (U${startPosition}) בארון ${rackId}`;

        this.currentEquipment = { name: equipmentName, rackId, startPosition };

        // איפוס מצב תצוגה
        const uploadContainer = document.querySelector(
            '.connections-upload-container');
        if (uploadContainer) uploadContainer.style.display = 'none';

        const addContainer = document.querySelector(
            '.add-connection-container');
        if (addContainer) addContainer.style.display = 'none';

        document.getElementById('saveConnectionsBtn').style.display    = 'none';
        document.getElementById('cancelEditBtn').style.display         = 'none';
        document.getElementById('editConnectionsBtn').style.display    = '';
        document.getElementById('exportConnectionsBtn').style.display  = '';
        const excelBtn = document.getElementById('exportConnectionsExcelBtn');
        if (excelBtn) excelBtn.style.display = '';

        const actionsCol = document.querySelector(
            '.actions-column:not(.pf-actions-column)');
        if (actionsCol) actionsCol.style.display = 'none';

        const pfActionsCol = document.querySelector('.pf-actions-column');
        if (pfActionsCol) pfActionsCol.style.display = 'none';

        const addPFBtn = document.getElementById('addPowerFeedBtn');
        if (addPFBtn) addPFBtn.style.display = 'none';

        // הצגת טעינה בשתי הטבלאות
        document.getElementById('connectionsTableBody').innerHTML = `
            <tr>
                <td colspan="6" class="loading-cell">
                    <div class="loading-spinner">
                        <i class="fas fa-spinner fa-spin"></i>
                        <span>טוען נתוני חיבורים...</span>
                    </div>
                </td>
            </tr>`;

        document.getElementById('powerFeedsTableBody').innerHTML = `
            <tr>
                <td colspan="7" class="loading-cell">
                    <div class="loading-spinner">
                        <i class="fas fa-spinner fa-spin"></i>
                        <span>טוען הזנות חשמל...</span>
                    </div>
                </td>
            </tr>`;

        document.getElementById('equipmentConnectionsModal').style.display = 'flex';

        try {
            // טעינת חיבורים והזנות חשמל במקביל
            const [connResponse, feedsResponse, statusResponse] = await Promise.all([
                fetch(`/DataCenter/GetEquipmentConnections` +
                    `?equipmentId=${encodeURIComponent(equipmentName)}` +
                    `&rackId=${encodeURIComponent(rackId)}` +
                    `&dataCenterType=${this.currentDataCenter}` +
                    `&startPosition=${startPosition}`),
                fetch(`/DataCenter/GetPowerFeeds` +
                    `?rackId=${encodeURIComponent(rackId)}` +
                    `&dataCenterType=${this.currentDataCenter}` +
                    `&startPosition=${startPosition}`),
                fetch(`/DataCenter/GetCompletionStatus` +
                    `?rackId=${encodeURIComponent(rackId)}` +
                    `&dataCenterType=${this.currentDataCenter}` +
                    `&startPosition=${startPosition}`)
            ]);

            // עדכון טבלת חיבורים
            if (!connResponse.ok) {
                throw new Error(`HTTP error! status: ${connResponse.status}`);
            }
            const connData = await connResponse.json();
            if (connData.success) {
                this.updateConnectionsTable(connData.connections || []);
            } else {
                throw new Error(connData.error || 'שגיאה בטעינת חיבורים');
            }

            // עדכון טבלת הזנות חשמל
            if (feedsResponse.ok) {
                const feedsData = await feedsResponse.json();
                if (feedsData.success) {
                    this.updatePowerFeedsTable(feedsData.feeds || []);
                } else {
                    this.updatePowerFeedsTable([]);
                }
            } else {
                // אם endpoint לא קיים עדיין - הצג ריק בשקט
                this.updatePowerFeedsTable([]);
            }

            // ── עדכון סטטוס "הושלם" לשתי הטבלאות ──
            this._currentCompletionStatus = {};

            if (statusResponse.ok) {
                try {
                    const statusData = await statusResponse.json();
                    if (statusData.success && statusData.status) {
                        this._currentCompletionStatus = statusData.status;
                        this._applyCompletionStatus(statusData.status);
                    }
                } catch (err) {
                    console.warn('[Completion] Could not load status:', err);
                }
            } else {
                // אין סטטוס - איפוס הכפתורים למצב ברירת מחדל
                this._applyCompletionStatus({
                    connectionsCompleted: false,
                    powerFeedsCompleted:  false
                });
            }

        } catch (error) {
            console.error('Error loading equipment connections:', error);
            document.getElementById('connectionsTableBody').innerHTML = `
                <tr>
                    <td colspan="6" class="error-cell">
                        <div class="error-message">
                            <i class="fas fa-exclamation-triangle"></i> 
                            שגיאה בטעינת נתונים: ${error.message}
                        </div>
                    </td>
                </tr>`;
        }

        // בדיקת הרשאת עריכה
        if (!this.canEdit) {
            document.getElementById('editConnectionsBtn').style.display = 'none';

            // *** הוסף: הסתרת כפתורי "הושלם" למשתמש ללא הרשאה ***
            const markConnBtn = document.getElementById('markConnectionsCompleteBtn');
            const markPowerBtn = document.getElementById('markPowerFeedsCompleteBtn');
            if (markConnBtn) markConnBtn.style.display = 'none';
            if (markPowerBtn) markPowerBtn.style.display = 'none';
        }
    }

    /**
     * הוספת badge "הושלם" לפריט ציוד
     * @param {HTMLElement} item   - אלמנט הציוד
     * @param {Object}      status - { connectionsCompleted, powerFeedsCompleted }
     * @private
     */
    _addEquipmentCompletionBadge(item, status) {
        // ── הסרת badge ישן ──
        item.querySelector('.equipment-completion-badge')?.remove();

        const connDone  = status?.connectionsCompleted ?? false;
        const powerDone = status?.powerFeedsCompleted  ?? false;

        if (!connDone && !powerDone) return;

        // ── קבע צבע, תיאור ואייקון לפי שילוב ──
        let color, titleText, symbol;

        if (connDone && powerDone) {
            color     = '#22c55e';
            titleText = 'חיבורים וחשמל הושלמו';
            symbol    = '✓✓';
        } else if (connDone) {
            color     = '#3b82f6';
            titleText = 'חיבורים הושלמו';
            symbol    = '✓';
        } else {
            color     = '#f59e0b';
            titleText = 'הזנות חשמל הושלמו';
            symbol    = '✓';
        }

        // ── וודא position: relative על הציוד ──
        if (getComputedStyle(item).position === 'static') {
            item.style.position = 'relative';
        }

        // ── צור badge ──
        const badge = document.createElement('span');
        badge.className = 'equipment-completion-badge';
        badge.title     = titleText;
        badge.textContent = symbol;

        badge.style.cssText = `
            position: absolute;
            right: 10px;
            min-width: 20px;
            height: 20px;
            border-radius: 50%;
            background: ${color};
            box-shadow: 0 0 4px ${color}99;
            pointer-events: none;
            z-index: 5;
            display: flex;
            align-items: center;
            justify-content: center;
            border: 1.5px solid white;
            font-size: 7px;
            font-weight: bold;
            color: white;
            line-height: 1;
            padding: 0 1px;
        `;

        item.appendChild(badge);

        // ── data attribute לסינון CSS עתידי ──
        item.setAttribute('data-completion',
            connDone && powerDone ? 'both'
            : connDone  ? 'connections'
            : 'powerfeeds'
        );
    }

    /**
     * טעינת אינדיקטורי "הושלם" לפריטי ציוד בארון
     * @param {string} rackId - מזהה הארון
     */
    async loadEquipmentCompletionIndicators(rackId) {
        try {
            const response = await fetch(
                `/DataCenter/GetAllCompletionStatuses` +
                `?dataCenterType=${this.currentDataCenter}`
            );

            if (!response.ok) return;

            const data = await response.json();
            if (!data.success || !Array.isArray(data.statuses)) return;

            const rackIdNorm = (rackId || '').trim().toLowerCase();

            // ── בנה מפה: startPosition → status ──
            const statusMap = {};

            data.statuses.forEach(s => {
                const sRackId = (
                    s.RackId || s.rackId || ''
                ).trim().toLowerCase();

                const sStartPos = parseInt(
                    s.StartPosition ?? s.startPosition ?? 0
                );

                const sConnDone =
                    s.HasConnectionsCompleted ??
                    s.hasConnectionsCompleted ??
                    false;

                const sPowerDone =
                    s.HasPowerFeedsCompleted ??
                    s.hasPowerFeedsCompleted ??
                    false;

                // ── התאם רק לארון הנוכחי ──
                if (sRackId === rackIdNorm &&
                    sStartPos > 0 &&
                    (sConnDone || sPowerDone)) {

                    statusMap[sStartPos] = {
                        connectionsCompleted: sConnDone,
                        powerFeedsCompleted:  sPowerDone
                    };
                }
            });

            if (Object.keys(statusMap).length === 0) return;

            // ── עדכן פריטי ציוד לפי מיקום ──
            const equipmentItems = document.querySelectorAll(
                '#rackContainer .equipment-item'
            );

            equipmentItems.forEach(item => {
                const itemPos = parseInt(
                    item.getAttribute('data-position') || '0'
                );
                if (itemPos <= 0) return;

                const status = statusMap[itemPos];
                if (!status) return;

                this._addEquipmentCompletionBadge(item, status);
            });

        } catch (error) {
            console.warn(
                '[CompletionIndicators] Could not load:', error.message
            );
        }
    }

    /**
     * שינוי סטטוס "הושלם" לטבלה שלמה
     * @param {string} tableType - 'connections' | 'powerfeeds'
     */
    async toggleCompletionStatus(tableType) {
        if (!this.canEdit) {
            this._notify('אין הרשאה לסמן הושלם', 'warning');
            return;
        }
        if (!this.currentEquipment) {
            this._notify('לא נבחר ציוד', 'error');
            return;
        }

        const btnId = tableType === 'connections'
            ? 'markConnectionsCompleteBtn'
            : 'markPowerFeedsCompleteBtn';

        const btn = document.getElementById(btnId);

        // ── קבע את הסטטוס ההפוך ──
        const currentStatus = this._currentCompletionStatus || {};
        const currentlyCompleted = tableType === 'connections'
            ? (currentStatus.connectionsCompleted ?? false)
            : (currentStatus.powerFeedsCompleted  ?? false);

        const newIsCompleted = !currentlyCompleted;

        // ── נעל כפתור למניעת לחיצות כפולות ──
        if (btn) {
            btn.disabled = true;
            btn.innerHTML =
                '<i class="fas fa-spinner fa-spin"></i> שומר...';
        }

        try {
            const response = await fetch(
                '/DataCenter/SetCompletionStatus', {
                method:      'POST',
                headers:     { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    rackId:         this.currentEquipment.rackId,
                    dataCenterType: this.currentDataCenter,
                    startPosition:  this.currentEquipment.startPosition,
                    tableType,
                    isCompleted:    newIsCompleted
                })
            });

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const data = await response.json();

            if (!data.success) {
                throw new Error(data.error || 'שגיאה בשמירת הסטטוס');
            }

            // ── עדכן סטטוס מקומי ──
            this._currentCompletionStatus = data.status;

            // ── עדכן ויזואלי של הכפתורים ──
            this._applyCompletionStatus(data.status);

            // ── עדכן badge על הארון במפה (רק אם כל הציודים הושלמו) ──
            await this._updateRackCompletionBadge(
                this.currentEquipment.rackId,
                data.status
            );

            // ── עדכן badge על הציוד בתצוגת הארון ──
            this._updateEquipmentItemBadge(
                this.currentEquipment.startPosition,
                data.status
            );

            this._notify(data.message,
                newIsCompleted ? 'success' : 'info');

        } catch (error) {
            console.error('[Completion] Error:', error);
            this._notify(
                `שגיאה בשמירת הסטטוס: ${error.message}`, 'error');

            // ── שחזר את מצב הכפתור ──
            if (btn) {
                this._applyCompletionButton(
                    btn, currentlyCompleted,
                    null, null, tableType);
            }
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    /**
     * עדכון badge "הושלם" על פריט ציוד ספציפי בתצוגת הארון
     * נקרא אחרי שמירת סטטוס הושלם - מעדכן בזמן אמת
     * @param {number} startPosition - מיקום ה-U של הציוד
     * @param {Object} status        - { connectionsCompleted, powerFeedsCompleted }
     * @private
     */
    _updateEquipmentItemBadge(startPosition, status) {
        if (!startPosition) return;

        const item = document.querySelector(
            `#rackContainer .equipment-item[data-position="${startPosition}"]`
        );

        if (!item) return;

        this._addEquipmentCompletionBadge(item, status);
    }

    /**
     * החלת סטטוס הושלם על שני הכפתורים
     * @param {Object} status
     * @private
     */
    _applyCompletionStatus(status) {
        if (!status) return;

        const connBtn  =
            document.getElementById('markConnectionsCompleteBtn');
        const powerBtn =
            document.getElementById('markPowerFeedsCompleteBtn');

        if (connBtn) {
            this._applyCompletionButton(
                connBtn,
                status.connectionsCompleted  ?? false,
                status.connectionsCompletedBy,
                status.connectionsCompletedAt,
                'connections'
            );
        }

        if (powerBtn) {
            this._applyCompletionButton(
                powerBtn,
                status.powerFeedsCompleted  ?? false,
                status.powerFeedsCompletedBy,
                status.powerFeedsCompletedAt,
                'powerfeeds'
            );
        }
    }

    /**
     * עדכון ויזואלי של כפתור הושלם אחד
     * @param {HTMLElement} btn
     * @param {boolean}     isCompleted
     * @param {string|null} completedBy
     * @param {string|null} completedAt  - ISO string
     * @param {string}      tableType
     * @private
     */
    _applyCompletionButton(btn, isCompleted,
                        completedBy, completedAt, tableType) {
        if (!btn) return;

        btn.classList.remove('completed', 'not-completed');

        const isConn = tableType === 'connections';
        const icon   = isConn ? 'fa-plug'  : 'fa-bolt';
        const color  = isConn ? '#3b82f6'  : '#f59e0b';
        const label  = isConn ? 'חיבורים' : 'חשמל';

        if (isCompleted) {
            btn.classList.add('completed');

            const dateStr = completedAt
                ? new Date(completedAt).toLocaleDateString('he-IL', {
                    day: '2-digit', month: '2-digit',
                    year: 'numeric', hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'UTC'
                })
                : '';

            btn.innerHTML = `
                <i class="fas fa-check-circle"
                style="color:#22c55e; font-size:1rem;"></i>
                ${label} הושלם
                ${completedBy || dateStr ? `
                    <small style="
                        display: block;
                        font-size: 0.7rem;
                        opacity: 0.8;
                        margin-top: 2px;
                        font-weight: normal;">
                        ${completedBy
                            ? this._escapeHtml(completedBy) : ''}
                        ${dateStr ? `| ${dateStr}` : ''}
                    </small>` : ''}`;

            btn.title =
                `סומן כהושלם` +
                (completedBy ? ` ע"י ${completedBy}` : '') +
                (dateStr ? ` ב-${dateStr}` : '') +
                '\nלחץ לביטול הסימון';
        } else {
            btn.classList.add('not-completed');
            btn.innerHTML = `
                <i class="fas ${icon}"
                style="color:${color};"></i>
                סמן ${label} כהושלם`;
            btn.title = `סמן את כל טבלת ה${label} כהושלמה`;
        }
    }

    /**
     * עדכון badge "הושלם" על הארון במפה
     * @param {string} rackId
     * @param {Object} status
     * @private
     */
    async _updateRackCompletionBadge(rackId, status) {
        if (!rackId) return;

        const rackEl = document.querySelector(
            `.room[data-rack-id="${CSS.escape(rackId)}"],` +
            `.rack[data-rack-id="${CSS.escape(rackId)}"]`
        );
        if (!rackEl) return;

        // ── הסר badge קודם תמיד ──
        rackEl.querySelector('.rack-completion-badge')?.remove();
        rackEl.removeAttribute('data-completion');

        // ── קבל את כל הציודים בארון ──
        const rackData = this.racksData[this.currentDataCenter]?.[rackId] || [];
        const totalEquipment = rackData.length;

        // אם אין ציוד בארון - אין badge
        if (totalEquipment === 0) return;

        // ── שלוף את כל סטטוסי ההשלמה לארון זה מהשרת ──
        try {
            const response = await fetch(
                `/DataCenter/GetAllCompletionStatuses` +
                `?dataCenterType=${this.currentDataCenter}`
            );
            if (!response.ok) return;

            const data = await response.json();
            if (!data.success || !Array.isArray(data.statuses)) return;

            // סנן רק סטטוסים של ארון זה
            const rackIdNorm = rackId.trim().toLowerCase();
            const rackStatuses = data.statuses.filter(s => {
                const sRackId = (s.RackId || s.rackId || '').trim().toLowerCase();
                return sRackId === rackIdNorm;
            });

            // אם אין סטטוסים כלל - אין badge
            if (rackStatuses.length === 0) return;

            // ── בדוק אם כל הציודים הושלמו ──
            // כמות ציודים שסומנו כהושלם (חיבורים)
            const connCompletedCount = rackStatuses.filter(s =>
                s.HasConnectionsCompleted ?? s.hasConnectionsCompleted ?? false
            ).length;

            // כמות ציודים שסומנו כהושלם (חשמל)
            const powerCompletedCount = rackStatuses.filter(s =>
                s.HasPowerFeedsCompleted ?? s.hasPowerFeedsCompleted ?? false
            ).length;

            // כל הציודים הושלמו = כמות מסומנים === סה"כ ציוד בארון
            const allConnDone  = connCompletedCount  >= totalEquipment;
            const allPowerDone = powerCompletedCount >= totalEquipment;

            // אם לא כל הציודים הושלמו - אין badge
            if (!allConnDone && !allPowerDone) return;

            // ── וודא position: relative ──
            if (getComputedStyle(rackEl).position === 'static') {
                rackEl.style.position = 'relative';
            }

            // ── קבע צבע ותיאור ──
            let color, titleText;

            if (allConnDone && allPowerDone) {
                color     = '#22c55e';
                titleText = `כל הציודים - חיבורים וחשמל הושלמו (${totalEquipment}/${totalEquipment})`;
            } else if (allConnDone) {
                color     = '#3b82f6';
                titleText = `כל הציודים - חיבורים הושלמו (${totalEquipment}/${totalEquipment})`;
            } else {
                color     = '#f59e0b';
                titleText = `כל הציודים - הזנות חשמל הושלמו (${totalEquipment}/${totalEquipment})`;
            }

            // ── צור badge ──
            const badge = document.createElement('span');
            badge.className = 'rack-completion-badge';
            badge.title     = titleText;

            badge.style.cssText = `
                position: absolute;
                bottom: 2px;
                left: 2px;
                width: 6px;
                height: 6px;
                min-width: 6px;
                min-height: 6px;
                border-radius: 50%;
                background: ${color};
                box-shadow: 0 0 4px ${color}99;
                pointer-events: none;
                z-index: 3;
                border: 1.5px solid white;
            `;

            rackEl.appendChild(badge);

            // ── data attribute לסינון CSS ──
            rackEl.setAttribute('data-completion',
                allConnDone && allPowerDone ? 'both'
                : allConnDone  ? 'connections'
                : 'powerfeeds');

        } catch (err) {
            console.warn('[RackCompletionBadge] Error:', err.message);
        }
    }

    /**
     * עדכון טבלת הזנות חשמל במצב צפייה
     * @param {Array} feeds - מערך הזנות חשמל
     */
    updatePowerFeedsTable(feeds) {
        const tableBody = document.getElementById('powerFeedsTableBody');
        if (!tableBody) return;

        tableBody.innerHTML = '';

        if (!feeds || feeds.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="7" class="empty-cell">
                        <div class="empty-message">
                            <i class="fas fa-info-circle"></i> 
                            אין הזנות חשמל מוגדרות
                        </div>
                    </td>
                </tr>`;
            return;
        }

        feeds.forEach(feed => {
            const row = document.createElement('tr');
            row.className = 'pf-view-mode-row';
            row.innerHTML = `
                <td class="pf-view-mode-cell">
                    ${this._escapeHtml(feed.socketType || '')}</td>
                <td class="pf-view-mode-cell">
                    ${this._escapeHtml(feed.voltage || '')}</td>
                <td class="pf-view-mode-cell">
                    ${this._escapeHtml(feed.current || '')}</td>
                <td class="pf-view-mode-cell">
                    ${this._escapeHtml(feed.consumption || '')}</td>
                <td class="pf-view-mode-cell">
                    ${this._escapeHtml(feed.pdu || '')}</td>
                <td class="pf-view-mode-cell">
                    ${this._escapeHtml(feed.notes || '')}</td>
                <td class="pf-actions-cell" style="display:none;"></td>`;
            tableBody.appendChild(row);
        });
    }

    /**
 * הוספת שורת חיבור חדשה
 */
    addNewConnectionRow() {
        const tableBody = document.getElementById('connectionsTableBody');

        if (tableBody.querySelector('.empty-cell')) {
            tableBody.innerHTML = '';
        }

        const row = document.createElement('tr');
        row.className = 'edit-mode-row';
        row.innerHTML = `
            <td class="edit-mode-cell">
                <input type="text" 
                    class="connection-port" 
                    value="1" 
                    placeholder="1 / SFP1 / 1-2">
            </td>
            <td class="edit-mode-cell">
                <select class="connection-type">
                    <option value="RJ45">RJ45</option>
                    <option value="Optic">Optic</option>
                    <option value="MGMT">MGMT</option>
                    <option value="ILO">ILO</option>
                    <option value="MPO">MPO</option>
                    <option value="MPO-3">MPO-3</option>
                    <option value="MPO-4">MPO-4</option>
                    <option value="MPO-12">MPO-12</option>
                    <option value="MTP">MTP</option>
                    <option value="DAC">DAC</option>
                    <option value="Other">Other</option>
                </select>
            </td>
            <td class="edit-mode-cell">
                <select class="connection-speed">
                    <option value="" selected>בחר</option>
                    <option value="1MB">1MB</option>
                    <option value="100MB">100MB</option>
                    <option value="1G">1G</option>
                    <option value="10G">10G</option>
                    <option value="16G">16G</option>
                    <option value="25G">25G</option>
                    <option value="32G">32G</option>
                    <option value="40G">40G</option>
                    <option value="100G">100G</option>
                </select>
            </td>
            <td class="edit-mode-cell">
                ${this._buildConnectionTargetHTML()}
            </td>
            <td class="edit-mode-cell">
                <input type="text" class="connection-description" value="">
            </td>
            <td class="actions-cell">
                <button class="btn-delete-connection" 
                        onclick="dataCenterManager.deleteConnectionRow(this)">
                    <i class="fas fa-trash"></i>
                </button>
            </td>`;

        tableBody.appendChild(row);

        // הגדרת autocomplete לשורה החדשה
        const targetCell   = row.querySelector('td:nth-child(4)');
        const equipmentList = this.getAllEquipmentList();
        this._setupAutocomplete(targetCell, equipmentList);
    }

    /**
     * מחיקת שורת חיבור
     * @param {HTMLElement} button - כפתור המחיקה שנלחץ
     */
    deleteConnectionRow(button) {
        const row = button.closest('tr');
        row.remove();

        // אם אין יותר שורות, הצג שורת "אין נתונים"
        const tableBody = document.getElementById('connectionsTableBody');
        if (tableBody.children.length === 0) {
            tableBody.innerHTML = `
            <tr>
                <td colspan="5" class="empty-cell">
                    <div class="empty-message"><i class="fas fa-info-circle"></i> אין חיבורים מוגדרים לציוד זה</div>
                </td>
            </tr>`;
        }
    }

    /**
 * שמירת חיבורי הציוד
 */
    async saveEquipmentConnections() {
        if (!this.currentEquipment) {
            this._notify('לא נבחר ציוד לשמירת חיבורים', 'error');
            return;
        }

        const saveBtn = document.getElementById('saveConnectionsBtn');
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> שומר...';
        }

        try {
            // ── איסוף חיבורים ──
            const connections = [];
            const rows = document.querySelectorAll(
                '#connectionsTableBody tr.edit-mode-row');

            rows.forEach(row => {
                const portInput        = row.querySelector('.connection-port');
                const typeSelect       = row.querySelector('.connection-type');
                const equipmentNameInput = row.querySelector('.equipment-name-input');
                const rackIdInput      = row.querySelector('.rack-id-input');
                const positionInput    = row.querySelector('.position-input');
                const targetPortInput  = row.querySelector('.target-port-input');
                const descriptionInput = row.querySelector('.connection-description');
                const speedSelect      = row.querySelector('.connection-speed');

                if (portInput && typeSelect && equipmentNameInput && descriptionInput) {
                    let connectedTo = '';
                    const equipmentName = equipmentNameInput.value.trim();
                    const rackId        = rackIdInput?.value.trim()      || '';
                    const position      = positionInput?.value.trim()    || '';
                    const targetPort    = targetPortInput?.value.trim()  || '';

                    if (equipmentName) {
                        connectedTo = equipmentName;
                        if (rackId && position) {
                            connectedTo += ` (${rackId} / U-${position}`;
                            if (targetPort) {
                                connectedTo += ` / PORT ${targetPort}`;
                            }
                            connectedTo += ')';
                        }
                    }

                    // portInput עכשיו טקסט חופשי
                    const portValue = portInput.value.trim();

                    connections.push({
                        port:        portValue,
                        type:        typeSelect.value,
                        speed:       speedSelect?.value || '',
                        connectedTo,
                        description: descriptionInput.value
                    });
                }
            });

            // ── איסוף הזנות חשמל ──
            const powerFeeds = this._collectPowerFeedsFromTable();

            // ── שמירה עם retry ──
            const maxRetries = 3;
            let lastError = null;

            for (let attempt = 0; attempt < maxRetries; attempt++) {
                try {
                    if (attempt > 0) {
                        await new Promise(resolve =>
                            setTimeout(resolve, 500 * attempt));
                        this._notify(
                            `מנסה שוב... (${attempt + 1}/${maxRetries})`, 'info');
                    }

                    const response = await fetch(
                        `/DataCenter/SaveEquipmentConnections`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            equipmentId:   this.currentEquipment.name,
                            rackId:        this.currentEquipment.rackId,
                            dataCenterType: this.currentDataCenter,
                            startPosition: this.currentEquipment.startPosition,
                            connections,
                            powerFeeds      // ← חדש
                        })
                    });

                    if (!response.ok) {
                        throw new Error(`HTTP error! status: ${response.status}`);
                    }

                    const data = await response.json();

                    if (data.success) {
                        this._notify('החיבורים וההזנות נשמרו בהצלחה', 'success');
                        this.showEquipmentConnectionsModal(
                            this.currentEquipment.name,
                            this.currentEquipment.rackId,
                            this.currentEquipment.startPosition
                        );
                        return;
                    } else {
                        if (data.error && data.error.includes('נעול')) {
                            lastError = data.error;
                            continue;
                        }
                        throw new Error(data.error || 'שגיאה בשמירה');
                    }
                } catch (fetchError) {
                    lastError = fetchError.message;
                    if (attempt === maxRetries - 1) throw fetchError;
                }
            }

            throw new Error(lastError || 'שגיאה בשמירה לאחר מספר ניסיונות');

        } catch (error) {
            console.error('Error saving equipment connections:', error);
            this._notify(`שגיאה בשמירה: ${error.message}`, 'error');
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = '<i class="fas fa-save"></i> שמור';
            }
        }
    }

    /**
     * טיפול בהעלאת קובץ חיבורים
     * @param {Event} event - אירוע שינוי קובץ
     */
    async handleConnectionsFileUpload(event) {
        const file = event.target.files[0];
        if (!file) return;

        // בדיקה שהקובץ הוא אקסל או CSV
        if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.xls') && !file.name.endsWith('.csv')) {
            this._notify('הקובץ חייב להיות בפורמט Excel או CSV', 'error');
            return;
        }

        // בדיקה שיש ציוד נוכחי
        if (!this.currentEquipment) {
            this._notify('לא נבחר ציוד להעלאת חיבורים', 'error');
            return;
        }

        try {
            // הצגת מצב טעינה
            document.getElementById('connectionsTableBody').innerHTML = `
        <tr>
            <td colspan="5" class="loading-cell">
                <div class="loading-spinner"><i class="fas fa-spinner fa-spin"></i><span>מעלה קובץ חיבורים...</span></div>
            </td>
        </tr>`;

            // יצירת FormData לשליחת הקובץ - כולל מיקום ה-U
            const formData = new FormData();
            formData.append('file', file);
            formData.append('equipmentId', this.currentEquipment.name);
            formData.append('rackId', this.currentEquipment.rackId);
            formData.append('dataCenterType', this.currentDataCenter);
            formData.append('startPosition', this.currentEquipment.startPosition);

            // שליחת הקובץ לשרת
            const response = await fetch('/DataCenter/UploadConnectionsFile', {
                method: 'POST',
                body: formData
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();

            if (data.success) {
                // בדיקה אם אנחנו במצב עריכה (אם כפתור העריכה מוסתר, אנחנו במצב עריכה)
                const isEditMode = document.getElementById('editConnectionsBtn').style.display === 'none';

                // המרת שמות השדות מ-camelCase ל-PascalCase אם צריך
                const formattedConnections = data.connections.map(conn => ({
                    port: conn.Port || conn.port,
                    type: conn.Type || conn.type,
                    speed: conn.Speed || conn.speed,
                    connectedTo: conn.ConnectedTo || conn.connectedTo,
                    description: conn.Description || conn.description
                }));

                if (isEditMode) {
                    // אם אנחנו במצב עריכה, נציג את הנתונים במצב עריכה
                    this.displayConnectionsInEditMode(formattedConnections);
                } else {
                    // אחרת, נציג את הנתונים במצב צפייה
                    this.updateConnectionsTable(formattedConnections);
                }

                this._notify('קובץ החיבורים נטען בהצלחה', 'success');
            } else {
                throw new Error(data.error || 'שגיאה בטעינת קובץ החיבורים');
            }
        } catch (error) {
            console.error('Error uploading connections file:', error);
            document.getElementById('connectionsTableBody').innerHTML = `
        <tr>
            <td colspan="5" class="error-cell">
                <div class="error-message"><i class="fas fa-exclamation-triangle"></i> שגיאה בהעלאת קובץ החיבורים: ${error.message}</div>
            </td>
        </tr>`;
            this._notify(`שגיאה בהעלאת קובץ החיבורים: ${error.message}`, 'error');
        } finally {
            // איפוס שדה הקובץ
            event.target.value = '';
        }
    }

    /**
 * הצגת חיבורים במצב עריכה
 * @param {Array} connections - מערך של חיבורים
 */
    displayConnectionsInEditMode(connections) {
        const tableBody = document.getElementById('connectionsTableBody');

        // ניקוי הטבלה
        tableBody.innerHTML = '';

        // אם אין חיבורים, הצג שורת "אין נתונים" ואפשר להוסיף חיבור חדש
        if (connections.length === 0) {
            tableBody.innerHTML = `
        <tr>
            <td colspan="5" class="empty-cell">
                <div class="empty-message"><i class="fas fa-info-circle"></i> אין חיבורים מוגדרים לציוד זה</div>
            </td>
        </tr>`;
            return;
        }

        // קבלת רשימת כל הציודים
        const equipmentList = this.getAllEquipmentList();

        // הוספת שורות החיבורים במצב עריכה
        connections.forEach((connection) => {
            // פירוק הערך הקיים לחלקים (אם הוא בפורמט המבוקש)
            let equipmentName = '';
            let rackId = '';
            let position = '';
            let targetPort = '';

            // ניסיון לחלץ את הערכים מהפורמט: "שם ציוד (ארון / U-מיקום / PORT מספר)"
            const match = connection.connectedTo?.match(/^(.*?)\s*\(([^\/]+)\/\s*U-?(\d+)\s*\/\s*PORT\s*(\d+)\)$/i);

            if (match) {
                equipmentName = match[1].trim();
                rackId = match[2].trim();
                position = match[3].trim();
                targetPort = match[4].trim();
            } else {
                // אם הפורמט לא תואם, נשתמש בערך המלא כשם הציוד
                equipmentName = connection.connectedTo || '';
            }

            const row = document.createElement('tr');
            row.className = 'edit-mode-row';
            row.innerHTML = `
        <td class="edit-mode-cell">
            <input type="text" class="connection-port" value="${connection.port}" 
                placeholder="1 / SFP1 / 1-2">
        </td>
        <td class="edit-mode-cell">
            <select class="connection-type">
                <option value="RJ45" ${connection.type === 'RJ45' ? 'selected' : ''}>RJ45</option>
                <option value="Optic" ${connection.type === 'Optic' ? 'selected' : ''}>Optic</option>
                <option value="MGMT" ${connection.type === 'MGMT' ? 'selected' : ''}>MGMT</option>
                <option value="ILO" ${connection.type === 'ILO' ? 'selected' : ''}>ILO</option>
                <option value="MPO" ${connection.type === 'MPO' ? 'selected' : ''}>MPO</option>
                <option value="MPO-3" ${connection.type === 'MPO-3' ? 'selected' : ''}>MPO-3</option>
                <option value="MPO-4" ${connection.type === 'MPO-4' ? 'selected' : ''}>MPO-4</option>
                <option value="MPO-12" ${connection.type === 'MPO-12' ? 'selected' : ''}>MPO-12</option>
                <option value="MTP" ${connection.type === 'MTP' ? 'selected' : ''}>MTP</option>
                <option value="DAC" ${connection.type === 'DAC' ? 'selected' : ''}>DAC</option>
                <option value="Other" ${connection.type === 'Other' || !connection.type ? 'selected' : ''}>Other</option>
            </select>
        </td>
        <td class="edit-mode-cell">
            <select class="connection-speed">
                <option value="" ${!connection.speed ? 'selected' : ''}>בחר</option>
                <option value="1MB" ${connection.speed === '1MB' ? 'selected' : ''}>1MB</option>
                <option value="100MB" ${connection.speed === '100MB' ? 'selected' : ''}>100MB</option>
                <option value="1G" ${connection.speed === '1G' ? 'selected' : ''}>1G</option>
                <option value="10G" ${connection.speed === '10G' ? 'selected' : ''}>10G</option>
                <option value="16G" ${connection.speed === '16G' ? 'selected' : ''}>16G</option>
                <option value="25G" ${connection.speed === '25G' ? 'selected' : ''}>25G</option>
                <option value="32G" ${connection.speed === '32G' ? 'selected' : ''}>32G</option>
                <option value="40G" ${connection.speed === '40G' ? 'selected' : ''}>40G</option>
                <option value="100G" ${connection.speed === '100G' ? 'selected' : ''}>100G</option>
            </select>
        </td>
        <td class="edit-mode-cell">
        <div class="connection-target-fields" style="display: flex; flex-direction: row; gap: 5px;">
                <div class="target-field">
                    <label>שם ציוד:</label>
                    <div class="autocomplete-container">
                        <input type="text" class="equipment-name-input" value="${equipmentName}" placeholder="הקלד לחיפוש...">
                        <div class="autocomplete-dropdown" style="display: none;"></div>
                    </div>
                </div>
                <div class="target-field">
                    <label>ארון:</label>
                    <input type="text" class="rack-id-input" value="${rackId}">
                </div>
                <div class="target-field">
                    <label>מיקום U:</label>
                    <input type="number" class="position-input" value="${position}" min="1" max="42">
                </div>
                <div class="target-field">
                    <label>פורט:</label>
                    <input type="number" class="target-port-input" value="${targetPort || '1'}" min="1">
                </div>
            </div>
        </td>
        <td class="edit-mode-cell">
            <input type="text" class="connection-description" value="${connection.description || ''}">
        </td>
        <td class="actions-cell">
            <button class="btn-delete-connection" onclick="dataCenterManager.deleteConnectionRow(this)">
                <i class="fas fa-trash"></i>
            </button>
        </td>`;
            tableBody.appendChild(row);

            // הוספת פונקציונליות השלמה אוטומטית לשדה שם הציוד
            const targetCell = row.querySelector('td:nth-child(4)');
            const equipmentInput = targetCell.querySelector('.equipment-name-input');
            const dropdown = targetCell.querySelector('.autocomplete-dropdown');
            const rackInput = targetCell.querySelector('.rack-id-input');
            const positionInput = targetCell.querySelector('.position-input');
            const targetPortInput = targetCell.querySelector('.target-port-input');

            // אירוע הקלדה - חיפוש והצגת תוצאות
            equipmentInput.addEventListener('input', () => {
                const searchTerm = equipmentInput.value.toLowerCase();

                if (searchTerm.length < 2) {
                    dropdown.style.display = 'none';
                    return;
                }

                // סינון הציודים לפי מונח החיפוש
                const filteredEquipment = equipmentList.filter(equip =>
                    equip.name.toLowerCase().includes(searchTerm)
                );

                // הצגת התוצאות בדרופדאון
                if (filteredEquipment.length > 0) {
                    dropdown.innerHTML = filteredEquipment.slice(0, 10).map(equip => `
                    <div class="autocomplete-item" 
                        data-name="${equip.name}" 
                        data-rack="${equip.rackId}" 
                        data-position="${equip.position}">
                        <span class="equip-name">${equip.name}</span> |
                        <span class="equip-dataCenterType">${equip.dataCenterType}</span> |
                        <span class="equip-rack">${equip.rackId}</span> | 
                        <span class="equip-position">U${equip.position}</span>
                    </div>
                `).join('');

                    // הוספת אירועי לחיצה על פריטים
                    dropdown.querySelectorAll('.autocomplete-item').forEach(item => {
                        item.addEventListener('click', () => {
                            const name = item.getAttribute('data-name');
                            const rack = item.getAttribute('data-rack');
                            const position = item.getAttribute('data-position');

                            // עדכון הערכים בשדות המתאימים
                            equipmentInput.value = name;
                            rackInput.value = rack;
                            positionInput.value = position;

                            dropdown.style.display = 'none';
                        });
                    });

                    dropdown.style.display = 'block';
                } else {
                    dropdown.style.display = 'none';
                }
            });

            // סגירת הדרופדאון בלחיצה מחוץ לשדה
            document.addEventListener('click', (e) => {
                if (!targetCell.querySelector('.autocomplete-container').contains(e.target)) {
                    dropdown.style.display = 'none';
                }
            });
        });
    }

    /**
     * סגירת מודל חיבורי ציוד
     */
    closeEquipmentConnectionsModal() {
        document.getElementById('equipmentConnectionsModal').style.display = 'none';
        this.currentEquipment = null;
    }

    /**
 * יצירת מודל לתצוגת חדר שרתים
 */
    createDataCenterModal() {
        if (document.getElementById('dataCenterModal')) return;

        const modalHTML = `
    <div id="dataCenterModal" class="modal-overlay">
        <div class="modal-content datacenter-modal">
            <div class="modal-header">
                <h3><i class="fas fa-server"></i> 
                    <span id="dataCenterTitle">חדר שרתים</span>
                </h3>
                <button class="modal-close" 
                        onclick="dataCenterManager.closeDataCenterModal()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="modal-body">
                <div class="datacenter-search-container">
                    <div class="datacenter-search-row">
                        <div class="search-box search-box-equipment">
                            <input type="text" id="dataCenterSearchInput"
                                placeholder="חפש ציוד בארונות..."
                                onkeyup="dataCenterManager.searchEquipment()">
                            <i class="fas fa-search" style="color:#667eea;"></i>
                        </div>
                        <div id="searchResultsInfo" 
                             class="search-results-info" 
                             style="display: none;">
                            <span id="searchResultsCount">0</span> ארונות נמצאו
                            <button class="btn-clear-search" 
                                    onclick="dataCenterManager.clearEquipmentSearch()">
                                <i class="fas fa-times"></i> נקה
                            </button>
                        </div>
                    </div>
                    <div class="datacenter-search-row datacenter-free-row">
                        <button id="findFreeSpaceBtn">
                            <i class="fas fa-search"></i> חפש מקום פנוי
                        </button>
                        <button id="showMappingSummaryBtn"
                                style="
                                    background: linear-gradient(135deg,#6366f1,#8b5cf6);
                                    color: white;
                                    border: none;
                                    border-radius: 6px;
                                    padding: 7px 14px;
                                    cursor: pointer;
                                    font-size: 0.88rem;
                                    display: flex;
                                    align-items: center;
                                    gap: 6px;
                                    transition: opacity 0.2s;
                                "
                                onmouseover="this.style.opacity='0.85'"
                                onmouseout="this.style.opacity='1'"
                                onclick="dataCenterManager.showMappingSummaryModal()">
                            <i class="fas fa-chart-pie"></i> סיכום מיפויים
                        </button>
                        <div id="freeSpaceResultsInfo" 
                            class="search-results-info free-space-results" 
                            style="display: none;">
                            <span id="freeSpaceResultsCount">0</span> ארונות עם מקום פנוי
                            <button class="btn-clear-search btn-clear-free-space-search"
                                    onclick="dataCenterManager.clearFreeSpaceSearch()">
                                <i class="fas fa-times"></i> נקה
                            </button>
                        </div>
                    </div>
                </div>

                <!-- *** wrapper לסקייל *** -->
                <div class="datacenter-scale-wrapper">
                    <div class="datacenter-scale-inner" id="datacenterScaleInner">
                        <div id="dataCenterContainer" 
                             class="datacenter-container"></div>
                    </div>
                </div>
            </div>
            <div class="modal-footer">
                <button id="dcPermissionsBtn"
                        class="btn-primary"
                        style="display:none;"
                        onclick="dataCenterManager.openPermissionsModal()">
                    <i class="fas fa-user-shield"></i>
                    ניהול הרשאות
                </button>
                <button class="btn-primary" onclick="dataCenterManager.showAllRacks()">
                    <i class="fas fa-th-list"></i> צפה בכל הארונות
                </button>
                <button class="btn-cancel" onclick="dataCenterManager.closeDataCenterModal()">
                    <i class="fas fa-times"></i> סגור
                </button>
            </div>
        </div>
    </div>`;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
        this.createFindFreeSpaceModal();

        const freeSpaceButton = document.getElementById('findFreeSpaceBtn');
        if (freeSpaceButton) {
            freeSpaceButton.addEventListener('click',
                () => this.openFindFreeSpaceModal());
        }

        const refreshButton = document.getElementById('refreshCurrentDataCenter');
        if (refreshButton) {
            refreshButton.addEventListener('click',
                () => this.refreshCurrentDataCenter());
        }

        const permBtn = document.getElementById('dcPermissionsBtn');

        if (permBtn) {
            if (this.currentUser?.role === 'Admin') {
                permBtn.style.removeProperty('display');
            } else {
                permBtn.style.setProperty('display', 'none', 'important');
            }
        }
    }

    /**
     * הצגת מודל סיכום מיפויים לאתר הנוכחי
     */
    async showMappingSummaryModal() {
        // ── יצירת מודל עם מצב טעינה ──
        const existingModal = document.getElementById('mappingSummaryModal');
        if (existingModal) existingModal.remove();

        const modal = document.createElement('div');
        modal.id = 'mappingSummaryModal';
        modal.className = 'modal-overlay';
        modal.style.display = 'flex';
        modal.innerHTML = `
            <div class="modal-content" style="
                max-width: 560px;
                width: 95%;
                direction: rtl;
            ">
                <div class="modal-header" style="
                    background: linear-gradient(135deg,#6366f1,#8b5cf6);
                    color: white;
                    border-radius: 8px 8px 0 0;
                ">
                    <h3 style="color:white; margin:0; display:flex; 
                            align-items:center; gap:8px;">
                        <i class="fas fa-chart-pie"></i>
                        סיכום מיפויים -
                        <span id="mappingSummaryTitle"></span>
                    </h3>
                    <button class="modal-close"
                            style="color:white; filter:brightness(2);"
                            onclick="document.getElementById('mappingSummaryModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body" id="mappingSummaryBody"
                    style="padding: 28px 24px;">
                    <div style="text-align:center; padding:30px; color:#888;">
                        <i class="fas fa-spinner fa-spin"
                        style="font-size:2rem; color:#6366f1;"></i>
                        <p style="margin-top:12px;">מחשב נתונים...</p>
                    </div>
                </div>
            </div>`;

        document.body.appendChild(modal);

        // ── עדכון כותרת ──
        const siteName = this.getDataCenterDisplayName(this.currentDataCenter);
        document.getElementById('mappingSummaryTitle').textContent = siteName;

        try {
            // ── שלב 1: נתוני ארונות מהקאש המקומי ──
            const racksData = this.racksData[this.currentDataCenter] || {};
            const rackIds   = Object.keys(racksData);
            const totalRacks = rackIds.length;

            // ── ספירת סה"כ ציודים ──
            let totalEquipment = 0;
            rackIds.forEach(rackId => {
                totalEquipment += (racksData[rackId] || []).length;
            });

            // ── שלב 2: שליפת נתוני תיעוד מהשרת ──
            // חיבורים
            const [connRes, powerRes, statusRes] = await Promise.all([
                fetch(`/DataCenter/GetAllDocumentationCounts` +
                    `?dataCenterType=${this.currentDataCenter}&type=connections`),
                fetch(`/DataCenter/GetAllDocumentationCounts` +
                    `?dataCenterType=${this.currentDataCenter}&type=powerfeeds`),
                fetch(`/DataCenter/GetAllCompletionStatuses` +
                    `?dataCenterType=${this.currentDataCenter}`)
            ]);

            // ── עיבוד תשובות ──
            let totalConnectionsDocs  = 0;
            let totalPowerFeedsDocs   = 0;
            let connCompletedCount    = 0;
            let powerCompletedCount   = 0;

            if (connRes.ok) {
                const connData = await connRes.json();
                if (connData.success) {
                    totalConnectionsDocs = connData.totalItems ?? 0;
                }
            }

            if (powerRes.ok) {
                const powerData = await powerRes.json();
                if (powerData.success) {
                    totalPowerFeedsDocs = powerData.totalItems ?? 0;
                }
            }

            // ── עיבוד סטטוסי השלמה ──
            // מכמה ציודים יש לפחות סטטוס אחד (חיבורים / חשמל)
            if (statusRes.ok) {
                const statusData = await statusRes.json();
                if (statusData.success && Array.isArray(statusData.statuses)) {

                    // קבץ לפי ציוד (rackId + startPosition = זהות ייחודית)
                    const uniqueConn  = new Set();
                    const uniquePower = new Set();

                    statusData.statuses.forEach(s => {
                        const key = `${s.RackId || s.rackId}__${
                            s.StartPosition ?? s.startPosition}`;

                        if (s.HasConnectionsCompleted ?? s.hasConnectionsCompleted)
                            uniqueConn.add(key);

                        if (s.HasPowerFeedsCompleted ?? s.hasPowerFeedsCompleted)
                            uniquePower.add(key);
                    });

                    connCompletedCount  = uniqueConn.size;
                    powerCompletedCount = uniquePower.size;
                }
            }

            // ── חישוב אחוזים ──
            const connPct  = totalEquipment > 0
                ? Math.round((connCompletedCount  / totalEquipment) * 100) : 0;
            const powerPct = totalEquipment > 0
                ? Math.round((powerCompletedCount / totalEquipment) * 100) : 0;
            const overallPct = Math.round((connPct + powerPct) / 2);

            // ── צבע לפי אחוז ──
            const pctColor = pct =>
                pct >= 80 ? '#22c55e' :
                pct >= 50 ? '#f59e0b' :
                pct >= 20 ? '#3b82f6' : '#dc3545';

            // ── בניית HTML ──
            document.getElementById('mappingSummaryBody').innerHTML = `

                <!-- ───── כרטיסי סטטיסטיקה ───── -->
                <div style="
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 12px;
                    margin-bottom: 24px;
                ">
                    <!-- ארונות -->
                    <div style="
                        background: #f0f4ff;
                        border: 1px solid #c7d2fe;
                        border-radius: 10px;
                        padding: 16px;
                        text-align: center;
                    ">
                        <div style="font-size:2rem; font-weight:700;
                                    color:#6366f1; line-height:1;">
                            ${totalRacks}
                        </div>
                        <div style="font-size:0.82rem; color:#6366f1;
                                    margin-top:4px;">
                            <i class="fas fa-server"></i>
                            סה"כ ארונות באתר
                        </div>
                    </div>

                    <!-- ציודים -->
                    <div style="
                        background: #f0fdf4;
                        border: 1px solid #bbf7d0;
                        border-radius: 10px;
                        padding: 16px;
                        text-align: center;
                    ">
                        <div style="font-size:2rem; font-weight:700;
                                    color:#16a34a; line-height:1;">
                            ${totalEquipment}
                        </div>
                        <div style="font-size:0.82rem; color:#16a34a;
                                    margin-top:4px;">
                            <i class="fas fa-microchip"></i>
                            סה"כ ציודים בארונות
                        </div>
                    </div>

                    <!-- תיעוד חיבורים -->
                    <div style="
                        background: #eff6ff;
                        border: 1px solid #bfdbfe;
                        border-radius: 10px;
                        padding: 16px;
                        text-align: center;
                    ">
                        <div style="font-size:2rem; font-weight:700;
                                    color:#1d4ed8; line-height:1;">
                            ${totalConnectionsDocs}
                        </div>
                        <div style="font-size:0.82rem; color:#1d4ed8;
                                    margin-top:4px;">
                            <i class="fas fa-plug"></i>
                            רשומות חיבורים מתועדות
                        </div>
                    </div>

                    <!-- תיעוד חשמל -->
                    <div style="
                        background: #fffbeb;
                        border: 1px solid #fed7aa;
                        border-radius: 10px;
                        padding: 16px;
                        text-align: center;
                    ">
                        <div style="font-size:2rem; font-weight:700;
                                    color:#b45309; line-height:1;">
                            ${totalPowerFeedsDocs}
                        </div>
                        <div style="font-size:0.82rem; color:#b45309;
                                    margin-top:4px;">
                            <i class="fas fa-bolt"></i>
                            רשומות הזנות חשמל מתועדות
                        </div>
                    </div>
                </div>

                <!-- ───── פס הפרדה ───── -->
                <div style="
                    font-weight: 600;
                    font-size: 0.95rem;
                    margin-bottom: 14px;
                    padding-bottom: 8px;
                    border-bottom: 2px solid #e5e7eb;
                ">
                    <i class="fas fa-tasks"></i>
                    התקדמות סימוני "הושלם" לציוד
                </div>

                <!-- ───── פסי התקדמות ───── -->

                <!-- חיבורים -->
                <div style="margin-bottom: 18px;">
                    <div style="
                        display: flex;
                        justify-content: space-between;
                        align-items: center;
                        margin-bottom: 6px;
                    ">
                        <div style="font-size:0.88rem;  
                                    font-weight:600;">
                            <i class="fas fa-plug"
                            style="color:#3b82f6; margin-left:5px;"></i>
                            חיבורים הושלמו
                        </div>
                        <div style="font-size:0.88rem; font-weight:700;
                                    color:${pctColor(connPct)};">
                            ${connCompletedCount} / ${totalEquipment}
                            <span style="
                                background: ${pctColor(connPct)}22;
                                color: ${pctColor(connPct)};
                                border-radius: 10px;
                                padding: 1px 7px;
                                font-size: 0.8rem;
                                margin-right: 4px;
                            ">${connPct}%</span>
                        </div>
                    </div>
                    <div style="
                        background: #e5e7eb;
                        border-radius: 99px;
                        height: 10px;
                        overflow: hidden;
                    ">
                        <div style="
                            width: ${connPct}%;
                            height: 100%;
                            background: ${pctColor(connPct)};
                            border-radius: 99px;
                            transition: width 0.6s ease;
                        "></div>
                    </div>
                </div>

                <!-- חשמל -->
                <div style="margin-bottom: 18px;">
                    <div style="
                        display: flex;
                        justify-content: space-between;
                        align-items: center;
                        margin-bottom: 6px;
                    ">
                        <div style="font-size:0.88rem; 
                                    font-weight:600;">
                            <i class="fas fa-bolt"
                            style="color:#f59e0b; margin-left:5px;"></i>
                            הזנות חשמל הושלמו
                        </div>
                        <div style="font-size:0.88rem; font-weight:700;
                                    color:${pctColor(powerPct)};">
                            ${powerCompletedCount} / ${totalEquipment}
                            <span style="
                                background: ${pctColor(powerPct)}22;
                                color: ${pctColor(powerPct)};
                                border-radius: 10px;
                                padding: 1px 7px;
                                font-size: 0.8rem;
                                margin-right: 4px;
                            ">${powerPct}%</span>
                        </div>
                    </div>
                    <div style="
                        background: #e5e7eb;
                        border-radius: 99px;
                        height: 10px;
                        overflow: hidden;
                    ">
                        <div style="
                            width: ${powerPct}%;
                            height: 100%;
                            background: ${pctColor(powerPct)};
                            border-radius: 99px;
                            transition: width 0.6s ease;
                        "></div>
                    </div>
                </div>

                <!-- ───── ציון כולל ───── -->
                <div style="
                    background: linear-gradient(135deg,
                        ${pctColor(overallPct)}11,
                        ${pctColor(overallPct)}22);
                    border: 1px solid ${pctColor(overallPct)}44;
                    border-radius: 10px;
                    padding: 14px 18px;
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    margin-top: 8px;
                ">
                    <div style="font-size:0.9rem; font-weight:600;
                                ">
                        <i class="fas fa-star"
                        style="color:${pctColor(overallPct)};
                                margin-left:6px;"></i>
                        ציון מיפוי כולל
                    </div>
                    <div style="
                        font-size: 1.6rem;
                        font-weight: 800;
                        color: ${pctColor(overallPct)};
                    ">
                        ${overallPct}%
                    </div>
                </div>

                <!-- ───── תאריך עדכון ───── -->
                <div style="
                    text-align: center;
                    margin-top: 16px;
                    font-size: 0.75rem;
                    color: #9ca3af;
                ">
                    <i class="fas fa-clock"></i>
                    עודכן: ${new Date().toLocaleString('he-IL', {
                        day:'2-digit', month:'2-digit', year:'numeric',
                        hour:'2-digit', minute:'2-digit'
                    })}
                </div>
            `;

        } catch (error) {
            console.error('[MappingSummary] Error:', error);
            document.getElementById('mappingSummaryBody').innerHTML = `
                <div style="text-align:center; padding:30px; color:#dc3545;">
                    <i class="fas fa-exclamation-triangle"
                    style="font-size:2rem;"></i>
                    <p style="margin-top:12px;">
                        שגיאה בטעינת הנתונים: ${error.message}
                    </p>
                </div>`;
        }
    }

    /**
     * התאמת גודל מפת חדר השרתים לגודל המסך
     * משתמש ב-CSS transform scale
     */
    applyResponsiveScale() {
        const scaleInner = document.getElementById('datacenterScaleInner');
        const scaleWrapper = document.querySelector('.datacenter-scale-wrapper');

        if (!scaleInner || !scaleWrapper) return;

        // קבלת הגודל הטבעי של התוכן
        const content = scaleInner.firstElementChild;
        if (!content) return;

        // איפוס transform לקבלת גודל אמיתי
        scaleInner.style.transform = 'none';

        // גודל התוכן הטבעי
        const naturalWidth = content.scrollWidth || content.offsetWidth;
        const naturalHeight = content.scrollHeight || content.offsetHeight;

        if (!naturalWidth || !naturalHeight) return;

        // גודל המיכל הזמין
        const wrapperWidth = scaleWrapper.clientWidth - 20; // padding
        const wrapperHeight = scaleWrapper.clientHeight - 20;

        if (!wrapperWidth || !wrapperHeight) return;

        // חישוב scale
        const scaleX = wrapperWidth / naturalWidth;
        const scaleY = wrapperHeight / naturalHeight;

        // השתמש בסקייל הקטן יותר כדי שהכל יתאים
        // אבל לא יותר מ-1 (לא להגדיל)
        const scale = Math.min(scaleX, scaleY, 1);

        // החל את הסקייל
        scaleInner.style.transform = `scale(${scale})`;
        scaleInner.style.transformOrigin = 'top right';

        // עדכן גובה ה-wrapper לפי הגובה האמיתי אחרי סקייל
        const scaledHeight = naturalHeight * scale;
        scaleWrapper.style.height = `${scaledHeight + 20}px`;
    }

    /**
     * הפעלת מאזין לשינוי גודל חלון
     */
    setupResizeObserver() {
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
        }

        const scaleWrapper = document.querySelector('.datacenter-scale-wrapper');
        if (!scaleWrapper) return;

        // ResizeObserver - מגיב לשינוי גודל המיכל
        this._resizeObserver = new ResizeObserver(() => {
            // debounce קטן למניעת קריאות מיותרות
            clearTimeout(this._resizeTimer);
            this._resizeTimer = setTimeout(() => {
                this.applyResponsiveScale();
            }, 50);
        });

        this._resizeObserver.observe(scaleWrapper);

        // גם מאזין לשינוי גודל חלון
        window.addEventListener('resize', () => {
            clearTimeout(this._resizeTimer);
            this._resizeTimer = setTimeout(() => {
                this.applyResponsiveScale();
            }, 100);
        });
    }

    createFindFreeSpaceModal() {
        if (document.getElementById('findFreeSpaceModal')) return;

        const modalHTML = `
    <div id="findFreeSpaceModal" class="modal-overlay" style="display:none;">
        <div class="modal-content">
            <div class="modal-header">
                <h3>
                    <i class="fas fa-search"></i>
                    חפש מקום פנוי בארון
                </h3>
                <button class="modal-close" 
                        onclick="dataCenterManager.closeFindFreeSpaceModal()">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <div class="modal-body">
                <div class="form-group">
                    <label class="form-label">
                        <i class="fas fa-ruler-vertical"></i>
                        כמה יחידות U אתה צריך?
                    </label>
                    <select id="freeSpaceUnitsSelect">
                        ${Array.from({ length: 42 }, (_, i) => i + 1)
                .map(n => `<option value="${n}" 
                                ${n === 1 ? 'selected' : ''}>
                                ${n}U
                            </option>`)
                .join('')}
                    </select>
                    <div class="free-space-hint">
                        <i class="fas fa-info-circle"></i>
                        <span>המערכת תחפש ארונות עם <strong>יחידות רציפות</strong> פנויות</span>
                    </div>
                </div>
            </div>

            <div class="modal-footer">
                <button class="btn-cancel"
                        onclick="dataCenterManager.closeFindFreeSpaceModal()">
                    <i class="fas fa-times"></i> ביטול
                </button>
                <button id="confirmFindFreeSpaceBtn">
                    <i class="fas fa-search"></i> חפש
                </button>
            </div>
        </div>
    </div>`;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
    }

    openFindFreeSpaceModal() {
        document.getElementById('findFreeSpaceModal').style.display = 'flex';

        const confirmFindFreeSpaceBtn = document.getElementById('confirmFindFreeSpaceBtn');
        if (confirmFindFreeSpaceBtn) {
            // ❌ הסר listener ישן כדי למנוע כפילויות
            const newBtn = confirmFindFreeSpaceBtn.cloneNode(true);
            confirmFindFreeSpaceBtn.parentNode.replaceChild(newBtn, confirmFindFreeSpaceBtn);

            newBtn.addEventListener('click', () => {
                // קרא את הערך בעת לחיצה, לא בעת פתיחה
                const units = parseInt(
                    document.getElementById('freeSpaceUnitsSelect').value
                );
                if (!isNaN(units) && units > 0) {
                    dataCenterManager.findAvailableSpace(units);
                }
            });
        }
    }

    closeFindFreeSpaceModal() {
        document.getElementById('findFreeSpaceModal').style.display = 'none';
    }

    async findAvailableSpace(requiredUnits) {
        this.closeFindFreeSpaceModal();

        if (!requiredUnits || requiredUnits <= 0) {
            this._notify('יש לבחור מספר יחידות תקין', 'error');
            return;
        }

        try {
            const isLayoutDC = this.currentDataCenter?.startsWith('layout:');

            // ── אתרים דינמיים: חישוב מקומי כולל ארונות ריקים ──
            if (isLayoutDC) {
                const racksData = this.racksData[this.currentDataCenter] || {};
                const roomId    = this.currentDataCenter.slice('layout:'.length);
                const roomData  = this._layoutRooms?.[roomId];

                // קבל את כל IDs הארונות מה-layout (כולל ריקים)
                const allRackIds = roomData?._sortedRackIds
                    || Object.keys(racksData);

                const results = [];

                allRackIds.forEach(rackId => {
                    const uSize      = this.getRackUSize(rackId) || 42;
                    const equipment  = racksData[rackId] || []; // ריק = []

                    // בנה מפת תפוסה
                    const occupied = new Set();
                    equipment.forEach(item => {
                        const start = item.startPosition || item.StartPosition || 0;
                        const size  = item.size_units    || item.SizeUnits     || 1;
                        for (let u = start; u < start + size && u <= uSize; u++) {
                            occupied.add(u);
                        }
                    });

                    // חפש רצף פנוי מספיק גדול
                    let consecutive = 0;
                    let hasSpace    = false;

                    for (let u = 1; u <= uSize; u++) {
                        if (!occupied.has(u)) {
                            consecutive++;
                            if (consecutive >= requiredUnits) {
                                hasSpace = true;
                                break;
                            }
                        } else {
                            consecutive = 0;
                        }
                    }

                    if (hasSpace) {
                        results.push({ rackId });
                    }
                });

                const rackIds = results.map(r => r.rackId);
                this.lastFreeSpaceResults = rackIds;
                this.highlightRacks(rackIds, 'freeSpace');

                const freeSpaceInfo  = document.getElementById('freeSpaceResultsInfo');
                const freeSpaceCount = document.getElementById('freeSpaceResultsCount');
                if (freeSpaceInfo && freeSpaceCount) {
                    freeSpaceCount.textContent = rackIds.length;
                    freeSpaceInfo.style.display = rackIds.length > 0 ? 'flex' : 'none';
                }

                const displayName = this._getDCDisplayName(this.currentDataCenter);

                if (rackIds.length === 0) {
                    this._notify(
                        `לא נמצא מקום פנוי ל-${requiredUnits}U בחדר ${displayName}`,
                        'info'
                    );
                } else {
                    this._notify(
                        `נמצאו ${rackIds.length} ארונות עם מקום פנוי ל-${requiredUnits}U`,
                        'success'
                    );
                }

                return; // ← יציאה מוקדמת לאתרים דינמיים
            }

            // ── אתרים קלאסיים (PT / RG): קריאה לשרת כרגיל ──
            const response = await fetch(
                `/DataCenter/FindAvailableSpace` +
                `?dataCenterType=${this.currentDataCenter}` +
                `&requiredUnits=${requiredUnits}`
            );

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            if (!data.success) {
                this._notify('שגיאה בחיפוש מקום פנוי', 'error');
                return;
            }

            const rackIds = data.results.map(r => r.rackId);
            this.lastFreeSpaceResults = rackIds;
            this.highlightRacks(rackIds, 'freeSpace');

            const freeSpaceInfo  = document.getElementById('freeSpaceResultsInfo');
            const freeSpaceCount = document.getElementById('freeSpaceResultsCount');
            if (freeSpaceInfo && freeSpaceCount) {
                freeSpaceCount.textContent = rackIds.length;
                freeSpaceInfo.style.display = rackIds.length > 0 ? 'flex' : 'none';
            }

            const displayName = this._layoutSiteName
                || (this._getDCDisplayName(this.currentDataCenter));

            if (rackIds.length === 0) {
                this._notify(
                    `לא נמצא מקום פנוי ל-${requiredUnits}U בחדר ${displayName}`,
                    'info'
                );
            } else {
                this._notify(
                    `נמצאו ${rackIds.length} ארונות עם מקום פנוי ל-${requiredUnits}U`,
                    'success'
                );
            }

        } catch (error) {
            console.error('Error finding available space:', error);
            this._notify(`שגיאה בחיפוש מקום פנוי: ${error.message}`, 'error');
        }
    }

    applyFreeSpaceResults(results, requiredUnits) {
        const rackElements = document.querySelectorAll('.rack.clickable, .room.clickable');

        // מפה: rackId → availableRanges
        this.freeSpaceMap = {};
        results.forEach(r => {
            this.freeSpaceMap[r.rackId] = r.availableRanges;
        });

        rackElements.forEach(rackEl => {
            const rackId = rackEl.getAttribute('data-rack-id');

            if (this.freeSpaceMap[rackId]) {
                rackEl.style.display = '';
                rackEl.classList.add('free-space-rack');
                rackEl.setAttribute('data-required-units', requiredUnits);
            } else {
                rackEl.style.display = 'none';
            }
        });

        this.updateSearchInfo(results.length, requiredUnits);
    }

    updateSearchInfo(count, units) {
        const info = document.getElementById('freeSpaceInfo');
        document.getElementById('freeSpaceCount').textContent = count;
        document.getElementById('freeSpaceUnits').textContent = units;
        info.style.display = 'block';
    }

    /**
    * רענון נתוני חדר השרתים הנוכחי בלבד
    */
    async refreshCurrentDataCenter() {
        if (!this.currentDataCenter) return;

        const refreshButton = document.getElementById('refreshCurrentDataCenter');
        if (refreshButton) refreshButton.style.display = 'none';

        const container = document.getElementById('dataCenterContainer');
        container.innerHTML = `
        <div class="loading-spinner">
            <i class="fas fa-spinner fa-spin"></i>
            <span>מרענן נתונים...</span>
        </div>`;

        try {
            const clearCacheResponse = await fetch(
                `/DataCenter/ClearCache?dataCenterType=${this.currentDataCenter}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            });

            if (!clearCacheResponse.ok) {
                throw new Error('שגיאה במחיקת קבצי הקאש');
            }

            this.racksData[this.currentDataCenter] = {};
            this.dataLoadingStatus[this.currentDataCenter] = false;

            await this.loadRacksData(this.currentDataCenter, true);

            if (this.currentDataCenter.startsWith('layout:') &&
                typeof this.showLayoutRoom === 'function') {
                this.showLayoutRoom(
                    this.currentDataCenter.slice('layout:'.length));
            } else {
                container.innerHTML = this.generateDataCenterHTML(this.currentDataCenter);
                this.setupRackEventListeners();
            }

            // *** הפעל סקייל אחרי רענון ***
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    this.applyResponsiveScale();
                });
            });

            this._notify(
                `נתוני חדר ${this.currentDataCenter} רועננו בהצלחה מהמקור`,
                'success'
            );

        } catch (error) {
            console.error('Error refreshing data center:', error);
            container.innerHTML = `
            <div class="error-message">
                <i class="fas fa-exclamation-triangle"></i> 
                שגיאה ברענון נתונים: ${error.message}
            </div>`;
            this._notify(
                `שגיאה ברענון נתוני חדר ${this.currentDataCenter}: ${error.message}`,
                'error'
            );
        }
    }

    /**
    * הצגת אינדיקציית טעינה ספציפית לחדר שרתים
    * @param {string} dataCenterType - סוג חדר השרתים
    * @param {string} message - הודעה להצגה
    */
    showDataCenterLoadingIndicator(dataCenterType, message = 'טוען נתונים...') {
        const container = document.getElementById('dataCenterContainer');
        if (container) {
            container.innerHTML = `
            <div class="loading-indicator">
                <div class="loading-spinner">
                    <i class="fas fa-spinner fa-spin"></i>
                </div>
                <div class="loading-message">
                    ${message} (${dataCenterType})
                </div>
                <div class="loading-progress">
                    <div class="progress-bar"></div>
                </div>
            </div>
        `;

            // אנימציה לסרגל ההתקדמות
            setTimeout(() => {
                const progressBar = container.querySelector('.progress-bar');
                if (progressBar) {
                    progressBar.style.width = '100%';
                }
            }, 100);
        }
    }

    /**
     * יצירת מודל לפרטי ארון
     */
    createRackDetailsModal() {
        if (document.getElementById('rackDetailsModal')) return;
        const modalHTML = `
    <div id="rackDetailsModal" class="modal-overlay">
        <div class="modal-content rack-details-modal">
            <div class="modal-header">
                <div class="header-actions">
                    <h3><i class="fas fa-server"></i> <span id="rackTitle">פרטי ארון</span></h3>
                    <div id="headerButtonsContainer" class="header-buttons"></div>
                </div>
                <button class="modal-close" onclick="dataCenterManager.closeRackDetails()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="modal-body">
                <div id="rackWithMetricsWrapper" style="
                    display: flex;
                    flex-direction: row;
                    align-items: flex-start;
                    gap: 10px;
                    height: 100%;
                    width: 100%;
                ">
                    <!-- מטריקות צד ימין (R) -->
                    <div id="metricsRightPanel" style="
                        width: 250px;
                        flex-shrink: 0;
                        display: flex;
                        flex-direction: column;
                        gap: 8px;
                        height: 36%;
                        align-self: stretch;
                        position: sticky;
                        top: 20%;
                        right: 20%;
                    "></div>

                    <!-- הארון עצמו - באמצע -->
                    <div id="rackContainer" class="rack-container" style="flex-shrink: 0;"></div>

                    <!-- מטריקות צד שמאל (L) -->
                    <div id="metricsLeftPanel" style="
                        width: 250px;
                        flex-shrink: 0;
                        display: flex;
                        flex-direction: column;
                        gap: 8px;
                        height: 36%;
                        align-self: stretch;
                        position: sticky;
                        top: 20%;
                        left: 20%;
                    "></div>
                </div>
            </div>
            <div class="modal-footer">
                <button class="btn-primary" onclick="dataCenterManager.exportRackData()">
                    <i class="fa-solid fa-print"></i> הדפס
                </button>
                <button class="btn-cancel" onclick="dataCenterManager.closeRackDetails()">
                    <i class="fas fa-times"></i> סגור
                </button>
            </div>
        </div>
    </div>`;
        document.body.insertAdjacentHTML('beforeend', modalHTML);
    }


    /**
     * סגירת מודל חדר שרתים
     */
    closeDataCenterModal() {
        document.getElementById('dataCenterModal').style.display = 'none';
        this.clearSearch();
        this.clearFreeSpaceSearch();

        // *** נקה ResizeObserver ***
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
    }

    /**
     * יצירת HTML לתצוגת חדר שרתים
     * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
     * @returns {string} - קוד HTML
     */
    generateDataCenterHTML(dataCenterType) {
        // בחירת תבנית HTML בהתאם לסוג חדר השרתים
        if (dataCenterType === 'RG') {
            return this.generateRGDataCenterHTML();
        } else if (dataCenterType === 'PT') {
            return this.generatePTDataCenterHTML();
        } else {
            return '<div class="error-message">סוג חדר שרתים לא נתמך</div>';
        }
    }

    /**
    * יצירת HTML לתצוגת חדר שרתים רמת גן
    * @returns {string} - קוד HTML
    */
    generateRGDataCenterHTML() {
        return `
    <div class="floor-plan-container">
      <!-- Room A -->
      <div class="floor-plan room-a">
        <h2 class="title-btn">חדר A - STORAGE</h2>
        <div class="building-wrapper">
          <div class="building-main">
            <!-- Row backgrounds -->
            <div class="row-bg row-bg-1"></div>
            <div class="row-bg row-bg-2"></div>
            <div class="row-bg row-bg-3"></div>
            <div class="row-bg row-bg-4"></div>
            <!-- Walls -->
            <div class="wall wall-left"></div>
            <div class="wall wall-top"></div>
            <div class="wall wall-right"></div>
            <div class="wall wall-bottom"></div>
            <!-- Rooms -->
            <div class="room room-a1-1 clickable" data-rack-id="A1-1"><span>A1-1</span></div>
            <div class="room room-a1-2 clickable" data-rack-id="A1-2"><span>A1-2</span></div>
            <div class="room room-a1-3 clickable" data-rack-id="A1-3"><span>A1-3</span></div>
            <div class="room room-a1-4 clickable" data-rack-id="A1-4"><span>A1-4</span></div>
            <div class="room room-a1-5 clickable" data-rack-id="A1-5"><span>A1-5</span></div>
            <div class="room room-a1-6 clickable" data-rack-id="A1-6"><span>A1-6</span></div>
            <div class="room room-a1-7 clickable" data-rack-id="A1-7"><span>A1-7</span></div>
            <div class="room room-a2-2 clickable" data-rack-id="A2-2"><span>A2-2</span></div>
            <div class="room room-a2-1 clickable" data-rack-id="A2-1"><span>A2-1</span></div>
            <div class="room room-a3-2 clickable" data-rack-id="A3-2"><span>A3-2</span></div>
            <div class="room room-a3-3 clickable" data-rack-id="A3-3"><span>A3-3</span></div>
            <div class="room room-a3-4 clickable" data-rack-id="A3-4"><span>A3-4</span></div>
            <div class="room room-a3-5 clickable" data-rack-id="A3-5"><span>A3-5</span></div>
            <div class="room room-a3-6 clickable" data-rack-id="A3-6"><span>A3-6</span></div>
            <div class="room room-a3-7 clickable" data-rack-id="A3-7"><span>A3-7</span></div>
            <div class="room room-a4-3 clickable" data-rack-id="A4-3"><span>A4-3</span></div>
            <div class="room room-a4-4 clickable" data-rack-id="A4-4"><span>A4-4</span></div>
            <div class="room room-a4-5 clickable" data-rack-id="A4-5"><span>A4-5</span></div>
            <div class="room room-a4-6 clickable" data-rack-id="A4-6"><span>A4-6</span></div>
            <div class="room room-a4-7 clickable" data-rack-id="A4-7"><span>A4-7</span></div>
          </div>

          <!-- Entrances -->
          <div class="entrance entrance-5"></div>
        </div>
      </div>

      <!-- Room B -->
      <div class="floor-plan room-b">
        <h2 class="title-btn">חדר ראשי - B</h2>
        <div class="building-wrapper">
          <div class="building-main">
            <!-- Row backgrounds -->
            <div class="row-bg row-bg-1-b"></div>
            <div class="row-bg row-bg-2-b"></div>
            <div class="row-bg row-bg-3-b"></div>
            <div class="row-bg row-bg-4-b"></div>
            <div class="row-bg row-bg-5"></div>
            <div class="row-bg row-bg-6"></div>
            <!-- Walls -->
            <div class="wall wall-left-b"></div>
            <div class="wall wall-top-b"></div>
            <div class="wall wall-right-b"></div>
            <div class="wall wall-bottom-b"></div>
            <!-- Rooms -->
            <div class="room room-b1-0 clickable" data-rack-id="B1-0"><span>B1-0</span></div>
            <div class="room room-b1-1 clickable" data-rack-id="B1-1"><span>B1-1</span></div>
            <div class="room room-b1-2 clickable" data-rack-id="B1-2"><span>B1-2</span></div>
            <div class="room room-b1-3 clickable" data-rack-id="B1-3"><span>B1-3</span></div>
            <div class="room room-b1-4 clickable" data-rack-id="B1-4"><span>B1-4</span></div>
            <div class="room room-b1-5 clickable" data-rack-id="B1-5"><span>B1-5</span></div>
            <div class="room room-b1-6 clickable" data-rack-id="B1-6"><span>B1-6</span></div>
            <div class="room room-b2-1 clickable" data-rack-id="B2-1"><span>B2-1</span></div>
            <div class="room room-b2-2 clickable" data-rack-id="B2-2"><span>B2-2</span></div>
            <div class="room room-b2-3 clickable" data-rack-id="B2-3"><span>B2-3</span></div>
            <div class="room room-b2-4 clickable" data-rack-id="B2-4"><span>B2-4</span></div>
            <div class="room room-b2-5 clickable" data-rack-id="B2-5"><span>B2-5</span></div>
            <div class="room room-b2-6 clickable" data-rack-id="B2-6"><span>B2-6</span></div>
            <div class="room room-b2-7 clickable" data-rack-id="B2-7"><span>B2-7</span></div>
            <div class="room room-b3-1 clickable" data-rack-id="B3-1"><span>B3-1</span></div>
            <div class="room room-b3-2 clickable" data-rack-id="B3-2"><span>B3-2</span></div>
            <div class="room room-b3-3 clickable" data-rack-id="B3-3"><span>B3-3</span></div>
            <div class="room room-b3-4 clickable" data-rack-id="B3-4"><span>B3-4</span></div>
            <div class="room room-b3-5 clickable" data-rack-id="B3-5"><span>B3-5</span></div>
            <div class="room room-b3-6 clickable" data-rack-id="B3-6"><span>B3-6</span></div>
            <div class="room room-b3-7 clickable" data-rack-id="B3-7"><span>B3-7</span></div>
            <div class="room room-b4-1 clickable" data-rack-id="B4-1"><span>B4-1</span></div>
            <div class="room room-b4-2 clickable" data-rack-id="B4-2"><span>B4-2</span></div>
            <div class="room room-b4-3 clickable" data-rack-id="B4-3"><span>B4-3</span></div>
            <div class="room room-b4-4 clickable" data-rack-id="B4-4"><span>B4-4</span></div>
            <div class="room room-b4-5 clickable" data-rack-id="B4-5"><span>B4-5</span></div>
            <div class="room room-b4-6 clickable" data-rack-id="B4-6"><span>B4-6</span></div>
            <div class="room room-b4-7 clickable" data-rack-id="B4-7"><span>B4-7</span></div>
            <div class="room room-b5-1 clickable" data-rack-id="B5-1"><span>B5-1</span></div>
            <div class="room room-b5-2 clickable" data-rack-id="B5-2"><span>B5-2</span></div>
            <div class="room room-b5-3 clickable" data-rack-id="B5-3"><span>B5-3</span></div>
            <div class="room room-b5-4 clickable" data-rack-id="B5-4"><span>B5-4</span></div>
            <div class="room room-b5-5 clickable" data-rack-id="B5-5"><span>B5-5</span></div>
            <div class="room room-b5-6 clickable" data-rack-id="B5-6"><span>B5-6</span></div>
            <div class="room room-b5-7 clickable" data-rack-id="B5-7"><span>B5-7</span></div>
            <div class="room room-b6-1 clickable" data-rack-id="B6-1"><span>B6-1</span></div>
            <div class="room room-b6-2 clickable" data-rack-id="B6-2"><span>B6-2</span></div>
            <div class="room room-b6-3 clickable" data-rack-id="B6-3"><span>B6-3</span></div>
            <div class="room room-b6-4 clickable" data-rack-id="B6-4"><span>B6-4</span></div>
            <div class="room room-b6-5 clickable" data-rack-id="B6-5"><span>B6-5</span></div>
            <div class="room room-b6-6 clickable" data-rack-id="B6-6"><span>B6-6</span></div>
            <div class="room room-b6-7 clickable" data-rack-id="B6-7"><span>B6-7</span></div>
          </div>

            <!-- Entrances -->
            <div class="entrance entrance-4"></div>
        </div>
      </div>
    </div>`;
    }

    /**
     * יצירת HTML לתצוגת חדר שרתים פתח תקווה
     * @returns {string} - קוד HTML
     */
    generatePTDataCenterHTML() {
        return `
    <div class="floor-plan">
        <div class="building-wrapper" style="padding: 32px;">
            <div class="building-main">
                <div class="datacenter-container">
                    <!-- Row backgrounds -->
                    <div class="row-bg row-bg-f"></div>
                    <div class="row-bg row-bg-d"></div>
                    <div class="row-bg row-bg-e"></div>
                    <div class="row-bg row-bg-c"></div>
                    <div class="row-bg row-bg-b"></div>
                    <div class="row-bg row-bg-a1"></div>
                    <div class="row-bg row-bg-a2"></div>

                    <!-- Walls -->
                    <div class="wall wall-left-outer"></div>
                    <div class="wall wall-top-main"></div>
                    <div class="wall wall-top-right"></div>
                    <div class="wall wall-top-outer-right"></div>
                    <div class="wall wall-top-outer-left"></div>
                    <div class="wall wall-right-outer"></div>
                    <div class="wall wall-bottom-outer"></div>
                    <div class="wall wall-vertical-1"></div>

                    <!-- Dashed areas -->
                    <div class="dashed-area-2"></div>
                    <div class="dashed-area-3"></div>
                    <!-- Racks - Row F -->
                    <div class="room room-f2 clickable" data-rack-id="F2"><span>F2</span></div>
                    <div class="room room-f3 clickable" data-rack-id="F3"><span>F3</span></div>
                    <div class="room room-f4 clickable" data-rack-id="F4"><span>F4</span></div>
                    <div class="room room-f5 clickable" data-rack-id="F5"><span>F5</span></div>
                    <div class="room room-f1-left clickable" data-rack-id="F1"><span>F1</span></div>
                    

                    <!-- Racks - Row E -->
                    <div class="room room-e8 clickable" data-rack-id="E8"><span>E8</span></div>
                    <div class="room room-e7 clickable" data-rack-id="E7"><span>E7</span></div>
                    <div class="room room-e6 clickable" data-rack-id="E6"><span>E6</span></div>
                    <div class="room room-e4 clickable" data-rack-id="E3 + E4"><span>E3+E4</span></div>
                    <div class="room room-e1 clickable" data-rack-id="E1"><span>E1</span></div>

                    <!-- Racks - Row D -->
                    <div class="room room-d2 clickable" data-rack-id="D2"><span>D2</span></div>
                    <div class="room room-d3 clickable" data-rack-id="D3"><span>D3</span></div>
                    <div class="room room-d4 clickable" data-rack-id="D4"><span>D4</span></div>
                    <div class="room room-d5 clickable" data-rack-id="D5"><span>D5</span></div>
                    <div class="room room-d6 clickable" data-rack-id="D6"><span>D6</span></div>
                    <div class="room room-d7 clickable" data-rack-id="D7"><span>D7</span></div>
                    <div class="room room-d8 clickable" data-rack-id="D8"><span>D8</span></div>

                    <!-- Racks - Row C -->
                    <div class="room room-c1 clickable" data-rack-id="C1"><span>C1</span></div>
                    <div class="room room-c2 clickable" data-rack-id="C2"><span>C2</span></div>
                    <div class="room room-c3 clickable" data-rack-id="C3"><span>C3</span></div>

                    <!-- Racks - Row B -->
                    <div class="room room-b1 clickable" data-rack-id="B1"><span>B1</span></div>
                    <div class="room room-b2 clickable" data-rack-id="B2"><span>B2</span></div>
                    <div class="room room-b3 clickable" data-rack-id="B3"><span>B3</span></div>
                    <div class="room room-b4 clickable" data-rack-id="B4"><span>B4</span></div>

                    <!-- Racks - Row A -->
                    <div class="room room-a1 clickable" data-rack-id="A1"><span>A1</span></div>
                    <div class="room room-a2 clickable" data-rack-id="A2"><span>A2</span></div>
                    <div class="room room-a3 clickable" data-rack-id="A3"><span>A3</span></div>
                    <div class="room room-a5 clickable" data-rack-id="A5"><span>A5</span></div>
                    <div class="room room-a6 clickable" data-rack-id="A6"><span>A6</span></div>
                    <div class="room room-a7 clickable" data-rack-id="A7"><span>A7</span></div>
                    <div class="room room-a8 clickable" data-rack-id="A8"><span>A8</span></div>
                    <div class="room room-a9 clickable" data-rack-id="A9"><span>A9</span></div>

                    <!-- Entrances -->
                    <div class="entrance entrance-left"></div>
                    <div class="entrance entrance-1"></div>
                    <div class="entrance entrance-2"></div>
                    <div class="entrance entrance-3"></div>
                </div>
            </div>
        </div>
    </div>`;
    }

    /**
     * הוספת מאזיני אירועים לארונות
     */
    setupRackEventListeners() {
        // Select both room and rack clickable elements
        const racks = document.querySelectorAll('.room.clickable, .rack.clickable');
        racks.forEach(rack => {
            rack.addEventListener('click', () => {
                const rackId = rack.getAttribute('data-rack-id');
                this.showRackDetails(rackId);
            });
        });
    }

    /**
     * טעינת נתוני ארון
     * @param {string} rackId - מזהה הארון
     * @returns {Array} - מערך של פריטי ציוד בארון
     */
    async loadRackData(rackId) {
        // Show loading message
        const loadingMessage = document.createElement('div');
        loadingMessage.className = 'loading-message';
        loadingMessage.innerHTML = '<i class="fas fa-spinner fa-spin"></i> טוען נתונים...';
        document.body.appendChild(loadingMessage);

        try {
            // Check if we have local data first - שימוש בנתונים לפי סוג חדר השרתים
            if (this.racksData[this.currentDataCenter] && Array.isArray(this.racksData[this.currentDataCenter][rackId]) && this.racksData[this.currentDataCenter][rackId].length > 0) {
                this.racksData[this.currentDataCenter][rackId] =
                    this.normalizeEquipmentList(
                        this.racksData[this.currentDataCenter][rackId]);
                return this.racksData[this.currentDataCenter][rackId];
            }

            try {
                // Try to load from server
                const response = await fetch(`/DataCenter/GetRackDetails?rackId=${rackId}&dataCenterType=${this.currentDataCenter}`);

                // Handle 404 specifically - return empty array instead of throwing error
                if (response.status === 404) {
                    console.warn(`Rack ${rackId} not found on server, using empty data`);
                    return [];
                }

                if (!response.ok) {
                    const errorText = await response.text();
                    throw new Error(`HTTP error! status: ${response.status}, message: ${errorText}`);
                }

                const data = await response.json();

                if (data.success) {
                    // Cache the data locally - שמירה לפי סוג חדר השרתים
                    if (!this.racksData[this.currentDataCenter]) {
                        this.racksData[this.currentDataCenter] = {};
                    }
                    this.racksData[this.currentDataCenter][rackId] =
                        this.normalizeEquipmentList(data.rackData || []);
                    return this.racksData[this.currentDataCenter][rackId];
                } else {
                    console.error('Error loading rack data:', data.error);
                    return [];
                }
            } catch (error) {
                console.error('Error fetching rack data:', error);

                // Show error message to user
                // this._notify(`שגיאה בטעינת נתוני ארון ${rackId}: ${error.message}`, 'error');

                // Return empty array on error
                return [];
            }
        } finally {
            // Remove loading message - this ensures it's removed even if there's an error
            if (document.body.contains(loadingMessage)) {
                document.body.removeChild(loadingMessage);
            }
        }
    }

    /**
    * יצירת מודל להצגת כל הארונות
    */
    createAllRacksModal() {
        // בדיקה אם המודל כבר קיים
        if (document.getElementById('allRacksModal')) return;
        const modalHTML = `
    <div id="allRacksModal" class="modal-overlay">
        <div class="modal-content all-racks-modal">
            <div class="modal-header">
                <h3><i class="fas fa-server"></i> כל הארונות - <span id="allRacksTitle">${this._getDCDisplayName(this.currentDataCenter)}</span></h3>
                <button class="modal-close" onclick="dataCenterManager.closeAllRacksModal()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="modal-body">
                <div id="allRacksContainer" class="all-racks-container"></div>
            </div>
            <div class="modal-footer">
                <button class="btn-primary" onclick="dataCenterManager.exportToExcel()">
                    <i class="fa-solid fa-file-excel"></i> ייצוא לאקסל
                </button>
                <button class="btn-primary" onclick="dataCenterManager.printAllRacks()">
                    <i class="fa-solid fa-print"></i> הדפס
                </button>
                <button class="btn-cancel" onclick="dataCenterManager.closeAllRacksModal()">
                    <i class="fas fa-times"></i> סגור
                </button>
            </div>
        </div>
    </div>`;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
    }

    /**
    * סגירת מודל פרטי ארון
    */
    closeRackDetails() {
        // סגירת המודל
        document.getElementById('rackDetailsModal').style.display = 'none';

        const rightPanel = document.getElementById('metricsRightPanel');
        const leftPanel = document.getElementById('metricsLeftPanel');
        if (rightPanel) rightPanel.innerHTML = '';
        if (leftPanel) leftPanel.innerHTML = '';

        // הסרת אלמנט המטריקות הישן אם קיים
        const metricsContainer = document.getElementById('rackMetricsContainer');
        if (metricsContainer) metricsContainer.remove();

        // ניקוי מיכל הכפתורים בכותרת
        const headerButtonsContainer = document.getElementById('headerButtonsContainer');
        if (headerButtonsContainer) headerButtonsContainer.innerHTML = '';

        // איפוס הארון הנוכחי
        this.currentRack = null;
    }

    /**
    * חיפוש ציוד בארונות
    */
    async searchEquipment() {
        const searchInput = document.getElementById('dataCenterSearchInput');
        const searchTerm = searchInput.value.trim().toLowerCase();
        this.lastSearchTerm = searchTerm;

        if (!searchTerm) {
            this.clearEquipmentSearch();
            return;
        }

        // מערך לשמירת הארונות שנמצאו בהם תוצאות
        const foundRacks = [];
        // נמצא את כל הארונות המוצגים כרגע בממשק
        const visibleRacks = document.querySelectorAll('.room.clickable, .rack.clickable');
        const visibleRackIds = Array.from(visibleRacks)
            .map(rack => rack.getAttribute('data-rack-id'));

        // תיקון: חפש בכל החדרים הזמינים, לא רק בנוכחי
        const dataToSearch = {};

        if (this.currentDataCenter && this.racksData[this.currentDataCenter] &&
            Object.keys(this.racksData[this.currentDataCenter]).length > 0) {
            // יש חדר נוכחי - חפש בו
            dataToSearch[this.currentDataCenter] = this.racksData[this.currentDataCenter];
        } else {
            // אין חדר נוכחי - חפש בכל החדרים
            Object.assign(dataToSearch, this.racksData);
        }

        for (const rackId of visibleRackIds) {
            // חפש בכל החדרים הרלוונטיים
            for (const dcType in dataToSearch) {
                if (!dataToSearch[dcType][rackId]) continue;

                const rackData = dataToSearch[dcType][rackId];
                const hasMatch = rackData.some(item =>
                    (item.Equipment && item.Equipment.toLowerCase().includes(searchTerm)) ||
                    (item.equipment && item.equipment.toLowerCase().includes(searchTerm))
                );

                // מצאנו התאמה בארון זה
                if (hasMatch && !foundRacks.includes(rackId)) {
                    foundRacks.push(rackId);
                }
            }
        }

        this.highlightRacks(foundRacks);

        // *** הגדרת משתנים ***
        const searchResultsCount = document.getElementById('searchResultsCount');
        const searchResultsInfo = document.getElementById('searchResultsInfo');
        if (searchResultsCount) searchResultsCount.textContent = foundRacks.length;
        if (searchResultsInfo) {
            searchResultsInfo.style.display = foundRacks.length > 0 ? 'flex' : 'none';
        }

        // *** חיפוש בגריטה ***
        // הסר תוצאות גריטה קודמות תמיד לפני חיפוש חדש
        const existingScrapResults = document.getElementById('scrapSearchResults');
        if (existingScrapResults) existingScrapResults.remove();

        try {
            const scrapResponse = await fetch(
                `/DataCenter/GetScrapItems?dataCenterType=${this.currentDataCenter}`
            );
            const scrapData = await scrapResponse.json();

            if (scrapData.success && scrapData.items?.length > 0) {
                const scrapMatches = scrapData.items.filter(item =>
                    item.equipment?.toLowerCase().includes(searchTerm)
                );

                // הצג רק אם יש תוצאות תואמות לחיפוש הנוכחי
                if (scrapMatches.length > 0) {
                    this._showScrapSearchResults(scrapMatches, searchTerm);
                }
                // אם אין תוצאות - החלון כבר הוסר למעלה, לא צריך לעשות כלום
            }
        } catch (error) {
            console.warn('Could not search scrap list:', error);
        }
    }

    // פונקציה חדשה להצגת תוצאות גריטה
    _showScrapSearchResults(items, searchTerm) {
        // הסר תוצאות קודמות
        const existing = document.getElementById('scrapSearchResults');
        if (existing) existing.remove();

        const container = document.createElement('div');
        container.id = 'scrapSearchResults';
        container.style.cssText = `
        position: fixed;
        background: #fff3cd;
        border: 1px solid #ffc107;
        border-radius: 6px;
        padding: 10px;
        margin-top: 5px;
        margin-right: 70%;
        z-index: 1000;
        max-width: 500px;
        box-shadow: 0 4px 8px rgba(0,0,0,0.1);
    `;

        container.innerHTML = `
        <div style="font-weight:bold; margin-bottom:8px; color:#856404;">
            נמצא גם ברשימת הגריטה (${items.length}):
        </div>
        ${items.map(item => `
            <div style="padding:4px 0; border-bottom:1px solid #ffeeba; 
                        font-size:0.85rem;">
                <strong>${this._escapeHtml(item.equipment)}</strong>
                ${item.rackId
                ? `| ארון: ${item.rackId}` : ''}
                ${item.startPosition
                ? `| U${item.startPosition}` : ''}
                <span style="color:#dc3545; font-size:0.8rem;">
                    (גריטה)
                </span>
            </div>
        `).join('')}
        <button onclick="document.getElementById('scrapSearchResults').remove()"
                style="margin-top:8px; margin-right:150px; font-size:0.8rem; 
                       background:none; border:1px solid #856404; 
                       border-radius:4px; padding:4px 10px; 
                       cursor:pointer;">
           סגור
        </button>
    `;

        // הוסף מתחת לשדה החיפוש
        const searchBox = document.querySelector('.search-box-equipment');
        if (searchBox) {
            searchBox.style.position = 'relative';
            searchBox.appendChild(container);
        }
    }

    /**
     * סימון ארונות שנמצאו בהם תוצאות חיפוש
     * @param {Array} rackIds - מערך של מזהי ארונות לסימון
     */
    highlightRacks(rackIds, type = 'search') {
        // type: 'search' | 'freeSpace'
        const cssClass = type === 'freeSpace' ? 'free-space-rack' : 'search-result';
        const otherClass = type === 'freeSpace' ? 'search-result' : 'free-space-rack';

        const allRacks = document.querySelectorAll('.room.clickable, .rack.clickable');
        allRacks.forEach(rack => {
            rack.classList.remove(cssClass); // הסר רק את הסוג הנוכחי
            // אל תגע בסוג האחר!
        });

        rackIds.forEach(rackId => {
            const rackElement = document.querySelector(
                `.room[data-rack-id="${rackId}"], .rack[data-rack-id="${rackId}"]`
            );
            if (rackElement) {
                rackElement.classList.add(cssClass);
            }
        });
    }

    clearFreeSpaceSearch() {
        const freeSpaceInfo = document.getElementById('freeSpaceResultsInfo');
        if (freeSpaceInfo) freeSpaceInfo.style.display = 'none';

        this.lastFreeSpaceResults = [];
        this.availableSpaceMap = {};
        this.freeSpaceMap = {};

        // הסר רק סימוני מקום פנוי
        const allRacks = document.querySelectorAll('.room.clickable, .rack.clickable');
        allRacks.forEach(rack => {
            rack.classList.remove('free-space-rack');
        });

        // אם יש חיפוש ציוד פעיל - הפעל אותו מחדש
        if (this.lastSearchTerm) {
            this.searchEquipment();
        }
    }

    clearEquipmentSearch() {
        const searchInput = document.getElementById('dataCenterSearchInput');
        const searchResultsInfo = document.getElementById('searchResultsInfo');

        if (searchInput) searchInput.value = '';
        if (searchResultsInfo) searchResultsInfo.style.display = 'none';
        this.lastSearchTerm = '';

        // *** הוסף: ניקוי תוצאות גריטה ***
        const scrapResults = document.getElementById('scrapSearchResults');
        if (scrapResults) scrapResults.remove();

        const allRacks = document.querySelectorAll('.room.clickable, .rack.clickable');
        allRacks.forEach(rack => {
            rack.classList.remove('search-result', 'search-highlight');
            if (this.lastFreeSpaceResults.includes(
                rack.getAttribute('data-rack-id'))) {
                rack.classList.add('free-space-rack');
            }
        });
    }

    /**
     * ניקוי החיפוש והסרת הסימונים
     */
    clearSearch() {
        const searchInput = document.getElementById('dataCenterSearchInput');
        const searchResultsInfo = document.getElementById('searchResultsInfo');

        // בדיקת null לפני שימוש
        if (searchInput) searchInput.value = '';
        if (searchResultsInfo) searchResultsInfo.style.display = 'none';

        this.lastSearchTerm = '';

        // בדיקה לפני הסרה
        const scrapResults = document.getElementById('scrapSearchResults');
        if (scrapResults) scrapResults.remove();

        const allRacks = document.querySelectorAll('.room.clickable, .rack.clickable');
        allRacks.forEach(rack => {
            rack.classList.remove('search-result');
            rack.classList.remove('search-highlight');
        });
    }

    /**
    * הוספת כפתור לצריכת חשמל וטמפרטורה
    */
    addRackMetricsButton() {
        // בדיקה אם הכפתור כבר קיים
        if (document.getElementById('viewRackMetricsBtn')) return;

        const rackTitle = document.getElementById('rackTitle');
        if (!rackTitle) return;

        // מציאת ה-header שמכיל את הכותרת
        const buttonsContainer = document.getElementById('headerButtonsContainer');

        const metricsButton = document.createElement('button');
        metricsButton.id = 'viewRackMetricsBtn';
        metricsButton.className = 'view-metrics-btn';
        metricsButton.innerHTML = '<i class="fas fa-chart-line"></i> צפה במטריקות';
        metricsButton.onclick = () => this.showRackMetrics(this.currentRack.id);
        metricsButton.style.marginRight = '10px'; // מרווח בין הכפתורים

        // הוספת הכפתור ליד כפתור הוספת ציוד אם קיים, אחרת לסוף ה-header
        if (metricsButton) {
            buttonsContainer.insertAdjacentElement('beforeend', metricsButton)
        } else {
            modalHeader.appendChild(metricsButton);
        }
    }

    /**
     * הוספת כפתור "העלה אקסל לארון" ליד כפתור הוספת ציוד
     * נקרא מתוך addEquipmentAddButton
     */
    addRackExcelUploadButton() {
        if (document.getElementById('uploadRackExcelBtn')) return;

        const buttonsContainer = document.getElementById('headerButtonsContainer');
        if (!buttonsContainer) return;

        // ── כפתור העלאה ──
        const uploadBtn = document.createElement('button');
        uploadBtn.id = 'uploadRackExcelBtn';
        uploadBtn.className = 'add-equipment-btn';
        uploadBtn.style.cssText = `
            background: linear-gradient(135deg, #1d6f42, #2e7d52);
            color: white;
            border: none;
        `;
        uploadBtn.innerHTML = '<i class="fas fa-file-excel"></i> העלה אקסל ארון';
        uploadBtn.onclick = () => this._showRackExcelUploadModal();

        buttonsContainer.insertAdjacentElement('beforeend', uploadBtn);
    }

    /**
     * הצגת מודל העלאת אקסל לארון ספציפי
     * @private
     */
    _showRackExcelUploadModal() {
        document.getElementById('rackExcelUploadModal')?.remove();

        const rackId = this.currentRack?.id;
        const rackName = this.getRackName(rackId);
        const uSize = this.getRackUSize(rackId);
        const existingCount = this.racksData[this.currentDataCenter]?.[rackId]?.length ?? 0;

        const modal = document.createElement('div');
        modal.id = 'rackExcelUploadModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '99999';
        modal.innerHTML = `
            <div class="modal-content" style="
                max-width: 560px;
                width: 95%;
                direction: rtl;
            ">
                <div class="modal-header" style="
                    background: linear-gradient(135deg, #1d6f42, #2e7d52);
                    color: white;
                    border-radius: 8px 8px 0 0;
                ">
                    <h3 style="color: white; margin: 0;">
                        <i class="fas fa-file-excel"></i>
                        העלאת אקסל לארון: ${this._escapeHtml(rackName)}
                    </h3>
                    <button class="modal-close"
                            style="color: white; filter: brightness(2);"
                            onclick="document.getElementById(
                                'rackExcelUploadModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="modal-body" style="
                    padding: 20px;
                    max-height: 70vh;
                    overflow-y: auto;
                ">

                    <!-- אזהרת דריסה -->
                    ${existingCount > 0 ? `
                    <div style="
                        background: #fff3cd;
                        border: 1px solid #ffc107;
                        border-radius: 8px;
                        padding: 12px 16px;
                        margin-bottom: 16px;
                    ">
                        <div style="
                            font-weight: 700;
                            color: #856404;
                            margin-bottom: 4px;
                        ">
                            <i class="fas fa-exclamation-triangle"></i>
                            שים לב!
                        </div>
                        <div style="color: #664d03; font-size: 0.88rem;">
                            הארון כרגע מכיל
                            <strong>${existingCount} ציודים</strong>.
                            <br>
                            העלאת הקובץ
                            <strong>תדרוס לחלוטין</strong>
                            את כל הציוד הקיים בארון.
                        </div>
                        <label style="
                            display: flex;
                            align-items: center;
                            gap: 8px;
                            margin-top: 10px;
                            cursor: pointer;
                            font-weight: 600;
                            color: #856404;
                        ">
                            <input type="checkbox"
                                id="rackExcelOverwriteConfirm"
                                style="
                                    width: 16px;
                                    height: 16px;
                                    accent-color: #856404;
                                ">
                            אני מאשר/ת דריסת הציוד הקיים
                        </label>
                    </div>` : `
                    <div style="
                        background: #d1e7dd;
                        border: 1px solid #a3cfbb;
                        border-radius: 8px;
                        padding: 10px 14px;
                        margin-bottom: 16px;
                        color: #0f5132;
                        font-size: 0.88rem;
                    ">
                        <i class="fas fa-info-circle"></i>
                        הארון ריק - ניתן להעלות קובץ אקסל עם ציודים.
                    </div>`}

                    <!-- הנחיות פורמט -->
                    <details style="
                        background: #f8f9fa;
                        border: 1px solid #dee2e6;
                        border-radius: 8px;
                        margin-bottom: 16px;
                    ">
                        <summary style="
                            padding: 12px 14px;
                            font-weight: 700;
                            color: #1d6f42;
                            cursor: pointer;
                            list-style: none;
                            display: flex;
                            align-items: center;
                            gap: 6px;
                        ">
                            <i class="fas fa-info-circle"></i>
                            פורמטים נתמכים (Excel / CSV) - לחץ להצגה
                            <i class="fas fa-chevron-down" style="margin-right:auto;"></i>
                        </summary>
                        <div style="padding: 0 14px 14px;">
                            <!-- תוכן ההנחיות כמו שהוא -->
                            <table style="
                            width: 100%;
                            border-collapse: collapse;
                            font-size: 0.82rem;
                        ">
                            <thead>
                                <tr style="background: #1d6f42; color: white;">
                                    <th style="padding: 5px 8px; text-align: right;">
                                        Equipment
                                    </th>
                                    <th style="padding: 5px 8px; text-align: right;">
                                        StartPosition (U)
                                    </th>
                                    <th style="padding: 5px 8px; text-align: right;">
                                        SizeUnits
                                    </th>
                                    <th style="padding: 5px 8px; text-align: right;">
                                        Type (אופציונלי)
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr style="background: #f0fdf4;">
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                    ">
                                        Dell PowerEdge R750
                                    </td>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                        text-align: center;
                                    ">
                                        1
                                    </td>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                        text-align: center;
                                    ">
                                        2
                                    </td>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                    ">
                                        server
                                    </td>
                                </tr>
                                <tr>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                    ">
                                        Cisco Catalyst 9300
                                    </td>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                        text-align: center;
                                    ">
                                        5
                                    </td>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                        text-align: center;
                                    ">
                                        1
                                    </td>
                                    <td style="
                                        padding: 5px 8px;
                                        border: 1px solid #dee2e6;
                                    ">
                                        switch
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                        <div style="
                            margin-top: 8px;
                            color: #6c757d;
                            font-size: 0.8rem;
                        ">
                            <i class="fas fa-lightbulb" style="color: #ffc107;"></i>
                            Type אפשרי: server / switch / storage / other
                            <br>
                            <i class="fas fa-lightbulb" style="color: #ffc107;"></i>
                            גודל הארון: ${uSize}U
                            (StartPosition בטווח 1-${uSize})
                        </div>
                        <div style="
                            margin-top: 12px;
                            padding: 10px;
                            background: #e8f5e9;
                            border: 1px solid #a5d6a7;
                            border-radius: 6px;
                            color: #1b5e20;
                        ">
                            <strong>
                                <i class="fas fa-server"></i>
                                אפשרות נוספת: Excel במבנה ארון
                            </strong>

                            <p style="margin: 8px 0 4px;">
                                ניתן להעלות קובץ Excel במבנה ארון,
                                בדומה לקובץ המתקבל בייצוא לאקסל.
                            </p>

                            <ul style="margin: 6px 0; padding-right: 20px;">
                                <li>עמודה עם מספרי U בסדר יורד</li>
                                <li>עמודה צמודה עם שמות הציודים</li>
                                <li>תאים ממוזגים לציוד בגודל מספר U</li>
                                <li>תמיכה בארונות בגדלים שונים</li>
                                <li>זיהוי אוטומטי של הפורמט</li>
                            </ul>
                        </div>
                    </details>

                    <!-- בחירת קובץ -->
                    <div style="
                        border: 2px dashed #1d6f42;
                        border-radius: 8px;
                        padding: 20px;
                        text-align: center;
                        cursor: pointer;
                        transition: background 0.2s;
                    "
                    id="rackExcelDropZone"
                    ondragover="event.preventDefault();
                        this.style.background='#f0fdf4';"
                    ondragleave="this.style.background='';"
                    ondrop="dataCenterManager._handleRackExcelDrop(event)">
                        <i class="fas fa-upload"
                        style="
                            font-size: 2rem;
                            color: #1d6f42;
                            display: block;
                            margin-bottom: 8px;
                        ">
                        </i>
                        <div style="
                            color: #1d6f42;
                            font-weight: 600;
                            margin-bottom: 6px;
                        ">
                            גרור קובץ לכאן או לחץ לבחירה
                        </div>
                        <div style="color: #6c757d; font-size: 0.82rem;">
                            Excel (.xlsx, .xls) או CSV
                        </div>
                        <input type="file"
                            id="rackExcelFileInput"
                            accept=".xlsx,.xls,.csv"
                            style="display: none;"
                            onchange="dataCenterManager
                                ._handleRackExcelFileSelect(event)">
                        <button type="button"
                                onclick="document.getElementById(
                                    'rackExcelFileInput').click()"
                                style="
                                    margin-top: 10px;
                                    background: #1d6f42;
                                    color: white;
                                    border: none;
                                    border-radius: 4px;
                                    padding: 7px 16px;
                                    cursor: pointer;
                                    font-size: 0.88rem;
                                ">
                            <i class="fas fa-folder-open"></i> בחר קובץ
                        </button>
                    </div>

                    <!-- שם הקובץ שנבחר -->
                    <div id="rackExcelFileName"
                        style="
                            display: none;
                            margin-top: 10px;
                            padding: 8px 12px;
                            background: #f0fdf4;
                            border: 1px solid #a3cfbb;
                            border-radius: 4px;
                            font-size: 0.88rem;
                            color: #0f5132;
                        ">
                    </div>

                    <!-- הודעת שגיאה -->
                    <div id="rackExcelError"
                        style="
                            display: none;
                            margin-top: 10px;
                            padding: 10px;
                            background: #fff5f5;
                            border: 1px solid #fca5a5;
                            border-radius: 4px;
                            color: #dc2626;
                            font-size: 0.88rem;
                        ">
                    </div>
                </div>

                <div class="modal-footer">
                    <button class="btn-cancel"
                            onclick="document.getElementById(
                                'rackExcelUploadModal').remove()">
                        <i class="fas fa-times"></i> ביטול
                    </button>
                    <button id="rackExcelSubmitBtn"
                            class="btn-primary"
                            style="background: #1d6f42; border-color: #1d6f42;"
                            onclick="dataCenterManager._submitRackExcelUpload()"
                            disabled>
                        <i class="fas fa-eye"></i> נתח והצג תצוגה מקדימה
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        modal.style.display = 'flex';

        // אם הארון ריק - אפשר כפתור מיד
        if (existingCount === 0) {
            // כפתור נשאר disabled עד שיבחר קובץ
        } else {
            // האזן לאישור דריסה
            document.getElementById('rackExcelOverwriteConfirm')
                ?.addEventListener('change', () => {
                    this._updateRackExcelSubmitBtn();
                });
        }
    }

    /**
     * טיפול ב-drag & drop של קובץ אקסל
     * @param {DragEvent} event
     */
    _handleRackExcelDrop(event) {
        event.preventDefault();
        const dropZone = document.getElementById('rackExcelDropZone');
        if (dropZone) dropZone.style.background = '';

        const file = event.dataTransfer?.files?.[0];
        if (file) {
            this._processRackExcelFile(file);
        }
    }

    /**
     * טיפול בבחירת קובץ דרך input
     * @param {Event} event
     */
    _handleRackExcelFileSelect(event) {
        const file = event.target.files?.[0];
        if (file) {
            this._processRackExcelFile(file);
        }
    }

    /**
     * עיבוד הקובץ שנבחר - ולידציה והצגת שם
     * @param {File} file
     * @private
     */
    _processRackExcelFile(file) {
        const errorEl = document.getElementById('rackExcelError');
        const fileNameEl = document.getElementById('rackExcelFileName');

        // ולידציה סוג קובץ
        const validTypes = [
            'application/vnd.openxmlformats-officedocument' +
                '.spreadsheetml.sheet',
            'application/vnd.ms-excel',
            'text/csv',
            'application/csv'
        ];
        const validExtensions = ['.xlsx', '.xls', '.csv'];
        const hasValidExt = validExtensions.some(ext =>
            file.name.toLowerCase().endsWith(ext)
        );

        if (!hasValidExt) {
            if (errorEl) {
                errorEl.textContent =
                    'קובץ לא נתמך. יש להעלות Excel (.xlsx, .xls) ' +
                    'או CSV בלבד.';
                errorEl.style.display = 'block';
            }
            return;
        }

        if (errorEl) errorEl.style.display = 'none';

        // שמירת הקובץ ב-state זמני
        this._pendingRackExcelFile = file;

        // הצגת שם הקובץ
        if (fileNameEl) {
            fileNameEl.innerHTML = `
                <i class="fas fa-file-excel"
                style="color: #1d6f42;"></i>
                <strong>${this._escapeHtml(file.name)}</strong>
                <span style="color: #6c757d; margin-right: 8px;">
                    (${(file.size / 1024).toFixed(1)} KB)
                </span>`;
            fileNameEl.style.display = 'block';
        }

        this._updateRackExcelSubmitBtn();
    }

    /**
     * עדכון מצב כפתור ה-submit
     * @private
     */
    _updateRackExcelSubmitBtn() {
        const btn = document.getElementById('rackExcelSubmitBtn');
        if (!btn) return;

        const hasFile = !!this._pendingRackExcelFile;
        const existingCount =
            this.racksData[this.currentDataCenter]
                ?.[this.currentRack?.id]?.length ?? 0;

        // אם יש ציוד קיים - צריך אישור
        const confirmChecked = existingCount === 0
            ? true
            : (document.getElementById(
                'rackExcelOverwriteConfirm')?.checked ?? false);

        btn.disabled = !(hasFile && confirmChecked);
    }

    /**
     * שליחת קובץ האקסל לשרת לדריסת הארון
     * @private
     */
    async _submitRackExcelUpload() {
        if (!this._pendingRackExcelFile) {
            this._notify('לא נבחר קובץ', 'warning');
            return;
        }

        if (!this.currentRack?.id) {
            this._notify('לא נבחר ארון', 'error');
            return;
        }

        const errorEl  = document.getElementById('rackExcelError');
        const submitBtn = document.getElementById('rackExcelSubmitBtn');

        if (errorEl) errorEl.style.display = 'none';

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> מנתח קובץ...';
        }

        try {
            const formData = new FormData();
            formData.append('file', this._pendingRackExcelFile);
            formData.append('rackId', this.currentRack.id);
            formData.append('dataCenterType', this.currentDataCenter);
            formData.append('saveNow', 'false'); // ← שלב 1: תצוגה מקדימה בלבד

            const response = await fetch('/DataCenter/UploadRackExcel', {
                method: 'POST',
                body: formData
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();

            if (!data.success)
                throw new Error(data.error || 'שגיאה בניתוח הקובץ');

            // ── הצג תצוגה מקדימה ──
            document.getElementById('rackExcelUploadModal')?.remove();
            this._showRackExcelPreview(data);

        } catch (error) {
            console.error('Error uploading rack Excel:', error);

            if (errorEl) {
                errorEl.innerHTML = `
                    <i class="fas fa-exclamation-triangle"></i>
                    שגיאה: ${this._escapeHtml(error.message)}`;
                errorEl.style.display = 'block';
            }

        } finally {
            if (submitBtn && document.body.contains(submitBtn)) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-upload"></i> העלה ודרוס';
            }
        }
    }

    /**
     * הצגת תצוגה מקדימה של הציודים שזוהו לפני שמירה
     * @param {Object} data - נתוני התשובה מהשרת
     */
    _showRackExcelPreview(data) {
        document.getElementById('rackExcelPreviewModal')?.remove();

        const rackId      = data.rackId;
        const rackName    = this.getRackName(rackId);
        const uLimit      = data.uLimit || this.getRackUSize(rackId);
        const items       = data.equipment || [];
        const existingCount = this.racksData[this.currentDataCenter]?.[rackId]?.length ?? 0;

        // ── בניית HTML של תצוגת ארון ──
        const rackPreviewHTML = this._buildRackPreviewHTML(items, uLimit, rackId);

        // ── בניית טבלת ציודים ──
        const tableHTML = this._buildEquipmentPreviewTable(items);

        // ── סטטיסטיקות ──
        const stats = this._calcPreviewStats(items);

        const modal = document.createElement('div');
        modal.id = 'rackExcelPreviewModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '99999';

        modal.innerHTML = `
            <div class="modal-content" style="
                max-width: 1100px;
                width: 97%;
                direction: rtl;
                max-height: 95vh;
                display: flex;
                flex-direction: column;
            ">
                <!-- כותרת -->
                <div class="modal-header" style="
                    background: linear-gradient(135deg, #1d6f42, #2e7d52);
                    color: white;
                    border-radius: 8px 8px 0 0;
                    flex-shrink: 0;
                ">
                    <div>
                        <h3 style="color: white; margin: 0 0 4px 0;">
                            <i class="fas fa-eye"></i>
                            תצוגה מקדימה - ארון ${this._escapeHtml(rackName)}
                        </h3>
                        <div style="font-size: 0.82rem; opacity: 0.85;">
                            זוהו <strong>${items.length}</strong> ציודים מהקובץ
                            — בדוק ואשר לפני שמירה
                        </div>
                    </div>
                    <button class="modal-close"
                            style="color: white; filter: brightness(2);"
                            onclick="document.getElementById('rackExcelPreviewModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <!-- גוף - גלילה -->
                <div style="
                    display: flex;
                    gap: 16px;
                    padding: 16px;
                    overflow-y: auto;
                    flex: 1;
                    min-height: 0;
                ">
                    <!-- עמודה שמאל: ארון ויזואלי -->
                    <div style="
                        flex-shrink: 0;
                        width: 220px;
                        display: flex;
                        flex-direction: column;
                        gap: 10px;
                    ">
                        <!-- כותרת ארון -->
                        <div style="
                            font-weight: 700;
                            font-size: 0.9rem;
                            color: #1d6f42;
                            padding-bottom: 6px;
                            border-bottom: 2px solid #1d6f42;
                        ">
                            <i class="fas fa-server"></i>
                            תצוגת ארון (${uLimit}U)
                        </div>

                        <!-- ארון ויזואלי -->
                        <div id="rackPreviewVisual" style="
                            border: 3px solid #333;
                            border-radius: 6px;
                            overflow: hidden;
                            background: #f8f9fa;
                        ">
                            ${rackPreviewHTML}
                        </div>
                    </div>

                    <!-- עמודה ימין: סטטיסטיקות + טבלה -->
                    <div style="flex: 1; display: flex; flex-direction: column; gap: 12px; min-width: 0;">

                        <!-- כרטיסי סטטיסטיקות -->
                        <div style="
                            display: grid;
                            grid-template-columns: repeat(4, 1fr);
                            gap: 8px;
                            flex-shrink: 0;
                        ">
                            ${this._buildStatCard(
                                items.length, 'סה"כ ציודים',
                                'fa-microchip', '#6366f1', '#f0f4ff')}
                            ${this._buildStatCard(
                                stats.servers, 'שרתים',
                                'fa-server', '#16a34a', '#f0fdf4')}
                            ${this._buildStatCard(
                                stats.switches, 'מתגים',
                                'fa-network-wired', '#1d4ed8', '#eff6ff')}
                            ${this._buildStatCard(
                                stats.freeU, 'U פנויים',
                                'fa-square', '#6b7280', '#f9fafb')}
                        </div>

                        ${existingCount > 0 ? `
                        <!-- אזהרת דריסה -->
                        <div style="
                            background: #fff3cd;
                            border: 1px solid #ffc107;
                            border-radius: 8px;
                            padding: 10px 14px;
                            font-size: 0.88rem;
                            color: #856404;
                            flex-shrink: 0;
                        ">
                            <i class="fas fa-exclamation-triangle"></i>
                            הארון מכיל כרגע <strong>${existingCount} ציודים</strong>
                            שיוחלפו לאחר האישור.
                        </div>` : ''}

                        <!-- כותרת טבלה -->
                        <div style="
                            font-weight: 700;
                            font-size: 0.9rem;
                            color: #333;
                            padding-bottom: 6px;
                            border-bottom: 2px solid #dee2e6;
                            flex-shrink: 0;
                        ">
                            <i class="fas fa-list"></i>
                            רשימת ציודים שזוהו
                        </div>

                        <!-- טבלה עם גלילה -->
                        <div style="
                            overflow-y: auto;
                            flex: 1;
                            min-height: 200px;
                            border: 1px solid #dee2e6;
                            border-radius: 6px;
                        ">
                            ${tableHTML}
                        </div>
                    </div>
                </div>

                <!-- footer -->
                <div class="modal-footer" style="flex-shrink: 0;">
                    <button class="btn-cancel"
                            onclick="document.getElementById(
                                'rackExcelPreviewModal').remove()">
                        <i class="fas fa-times"></i> ביטול
                    </button>
                    <button class="btn-cancel"
                            style="background: #6c757d; color: white; border-color: #6c757d;"
                            onclick="dataCenterManager._backToUploadModal()">
                        <i class="fas fa-arrow-right"></i> חזור להעלאה
                    </button>
                    <button class="btn-primary"
                            style="background: #1d6f42; border-color: #1d6f42;"
                            onclick="dataCenterManager._confirmSaveRackExcel()">
                        <i class="fas fa-save"></i>
                        אשר ושמור ${items.length} ציודים
                    </button>
                </div>
            </div>`;

        document.body.appendChild(modal);
        modal.style.display = 'flex';

        // שמור את הנתונים לשלב השמירה
        this._pendingPreviewData = data;
    }

    /**
     * בניית HTML של ארון ויזואלי לתצוגה מקדימה
     */
    _buildRackPreviewHTML(items, uLimit, rackId, options = {}) {
        const list = this.normalizeEquipmentList(items);
        const highlight = options.highlight || null;
        const ghost = options.ghost || null;
        if (ghost && ghost.start > 0 && ghost.size > 0) {
            const ghostEnd = ghost.start + ghost.size - 1;
            const overflow = ghost.start < 1
                || ghost.start + ghost.size - 1 > uLimit;
            const conflict = overflow || list.some(item => {
                const itemEnd = item.startPosition + item.size_units - 1;
                const samePiece = highlight
                    && item.startPosition === highlight.start
                    && (item.equipment || '') === (highlight.name || '');
                if (samePiece && options.ignoreHighlightOnTarget) return false;
                return ghost.start <= itemEnd && ghostEnd >= item.startPosition;
            });
            list.push({
                startPosition: ghost.start,
                size_units: ghost.size,
                equipment: ghost.name || 'מיקום חדש',
                type: conflict ? 'conflict' : 'ghost'
            });
        }

        // בנה מפה: U → item
        const uMap = {};
        list.forEach(item => {
            const start = item.startPosition || item.StartPosition || 0;
            const size  = item.size_units || item.sizeUnits || item.SizeUnits || 1;
            const name  = item.equipment    || item.Equipment     || '';
            const type  = item.type         || item.Type          || 'other';
            const end   = start + size - 1;
            const selected = !!(highlight
                && start === highlight.start
                && name === (highlight.name || name));

            for (let u = start; u <= end && u <= uLimit; u++) {
                uMap[u] = { name, type, size, isTop: u === end, selected };
            }
        });

        const ROW_H  = options.rowHeight || 14; // px לכל U
        const colors = {
            server:  { bg: '#d4edda', border: '#28a745', text: '#155724' },
            switch:  { bg: '#cce5ff', border: '#004085', text: '#004085' },
            storage: { bg: '#fff3cd', border: '#856404', text: '#856404' },
            other:   { bg: '#e2e3e5', border: '#6c757d', text: '#383d41' },
            ghost:   { bg: '#ede9fe', border: '#7c3aed', text: '#5b21b6' },
            conflict:{ bg: '#fee2e2', border: '#dc2626', text: '#991b1b' }
        };

        let html = `
            <div style="
                background: #2c2c2c;
                color: white;
                text-align: center;
                font-size: 10px;
                font-weight: bold;
                padding: 4px;
            ">${this._escapeHtml(this.getRackName(rackId))}</div>`;

        let u = uLimit;
        while (u >= 1) {
            const cell = uMap[u];

            if (cell && cell.isTop) {
                const blockH  = cell.size * ROW_H;
                const bottomU = u - cell.size + 1;
                const c       = colors[cell.type] || colors.other;
                const selectedOutline = cell.selected
                    ? 'outline:2px solid #f59e0b; outline-offset:-2px; z-index:1;'
                    : '';

                html += `
                <div style="
                    height: ${blockH}px;
                    background: ${c.bg};
                    border-left: 3px solid ${c.border};
                    border-bottom: 1px solid ${c.border};
                    ${selectedOutline}
                    display: flex;
                    align-items: center;
                    padding: 0 4px;
                    gap: 4px;
                    overflow: hidden;
                    box-sizing: border-box;
                " title="${this._escapeHtml(cell.name)} | U${bottomU}–U${u} | ${cell.size}U">
                    <span style="
                        font-size: ${options.rowHeight >= 12 ? '9px' : '8px'};
                        color: #666;
                        min-width: 18px;
                        text-align: center;
                        flex-shrink: 0;
                        line-height: 1.2;
                    ">U${u}</span>
                    <span style="
                        font-size: ${options.rowHeight >= 12
                            ? (cell.size === 1 ? '10px' : '11px')
                            : (cell.size === 1 ? '8px' : '9px')};
                        font-weight: 600;
                        color: ${c.text};
                        overflow: hidden;
                        text-overflow: ellipsis;
                        white-space: ${cell.size === 1 ? 'nowrap' : 'normal'};
                        word-break: break-word;
                        line-height: 1.2;
                    ">${this._escapeHtml(cell.name)}</span>
                    ${cell.size > 1 ? `<span style="
                        font-size: 7px;
                        background: ${c.border};
                        color: white;
                        border-radius: 2px;
                        padding: 1px 3px;
                        flex-shrink: 0;
                        margin-right: auto;
                    ">${cell.size}U</span>` : ''}
                </div>`;

                u -= cell.size;

            } else if (cell && !cell.isTop) {
                u--;
            } else {
                // U פנוי
                html += `
                <div style="
                    height: ${ROW_H}px;
                    background: #f8f9fa;
                    border-bottom: 1px solid #e9ecef;
                    display: flex;
                    align-items: center;
                    padding: 0 4px;
                    box-sizing: border-box;
                ">
                    <span style="
                        font-size: 7px;
                        color: #ccc;
                        min-width: 18px;
                        text-align: center;
                    ">U${u}</span>
                </div>`;
                u--;
            }
        }

        return html;
    }

    _parseCopyTargetValue(rawValue) {
        const value = String(rawValue || '');
        if (!value) return { dcType: '', rackId: '' };
        if (value.startsWith('layout:')) {
            const withoutPrefix = value.slice('layout:'.length);
            const colonIdx = withoutPrefix.indexOf(':');
            if (colonIdx < 0) return { dcType: '', rackId: '' };
            return {
                dcType: `layout:${withoutPrefix.substring(0, colonIdx)}`,
                rackId: withoutPrefix.substring(colonIdx + 1)
            };
        }
        const colonIdx = value.indexOf(':');
        if (colonIdx < 0) return { dcType: '', rackId: value };
        return {
            dcType: value.substring(0, colonIdx),
            rackId: value.substring(colonIdx + 1)
        };
    }

    async _ensureRackItems(dcType, rackId) {
        if (!dcType || !rackId) return [];
        if (!this.racksData[dcType]) this.racksData[dcType] = {};
        const cached = this.racksData[dcType][rackId];
        if (Array.isArray(cached)) return this.normalizeEquipmentList(cached);
        try {
            const response = await fetch(
                `/DataCenter/GetRackDetails?rackId=${encodeURIComponent(rackId)}` +
                `&dataCenterType=${encodeURIComponent(dcType)}`);
            if (!response.ok) {
                this.racksData[dcType][rackId] = [];
                return [];
            }
            const data = await response.json();
            const items = this.normalizeEquipmentList(data.rackData || []);
            this.racksData[dcType][rackId] = items;
            return items;
        } catch (error) {
            return [];
        }
    }

    _rackSideCard(title, subtitle, bodyHtml, accent) {
        return `
            <div style="
                width:250px; flex:0 0 250px;
                background:#fff; border:1px solid #d0d5dd;
                border-top:4px solid ${accent};
                border-radius:8px; overflow:hidden;
            ">
                <div style="padding:8px 10px; background:#f8fafc; border-bottom:1px solid #e5e7eb;">
                    <div style="font-weight:700; font-size:0.86rem; color:#111827;">${title}</div>
                    <div style="font-size:0.75rem; color:#667085; margin-top:2px;">${subtitle}</div>
                </div>
                <div style="max-height:520px; overflow:auto; background:#fff;">
                    ${bodyHtml}
                </div>
            </div>`;
    }

    async _paintMoveRackPreviews() {
        const ctx = this._movePreviewContext;
        if (!ctx) return;
        const sourceHost = document.getElementById(ctx.sourceHostId);
        const targetHost = document.getElementById(ctx.targetHostId);
        if (!sourceHost || !targetHost) return;

        const paintId = (this._movePreviewPaintId || 0) + 1;
        this._movePreviewPaintId = paintId;
        if (ctx.mode === 'cross') {
            ctx.removeFromSource = !!document.getElementById('actionMove')?.checked;
        }

        const sourceItems = await this._ensureRackItems(ctx.sourceDC, ctx.sourceRackId);
        if (paintId !== this._movePreviewPaintId) return;
        const sourceLimit = this.getRackUSize(ctx.sourceRackId) || 42;
        const sourceName = this.getRackName(ctx.sourceRackId);
        const sourceSite = this._getDCDisplayName(ctx.sourceDC);
        sourceHost.innerHTML = this._rackSideCard(
            'ארון מקור',
            `${this._escapeHtml(sourceName)} · ${sourceSite} · ${sourceLimit}U`,
            this._buildRackPreviewHTML(sourceItems, sourceLimit, ctx.sourceRackId, {
                rowHeight: 12,
                highlight: {
                    start: ctx.sourcePosition,
                    size: ctx.sourceSize,
                    name: ctx.equipment
                }
            }),
            '#0ea5e9'
        );
        this._scrollRackPreviewToFocus(sourceHost);

        const target = ctx.readTarget();
        if (!target.rackId) {
            targetHost.innerHTML = this._rackSideCard(
                'ארון יעד',
                'בחר ארון כדי לראות את הציוד',
                `<div style="padding:24px 12px; text-align:center; color:#667085;">
                    הארון יוצג כאן
                </div>`,
                '#7c3aed'
            );
            return;
        }

        const targetItems = await this._ensureRackItems(target.dcType, target.rackId);
        if (paintId !== this._movePreviewPaintId) return;
        const targetLimit = this.getRackUSize(target.rackId) || 42;
        const targetName = this.getRackName(target.rackId);
        const targetSite = this._getDCDisplayName(target.dcType);
        const sameRack = target.dcType === ctx.sourceDC
            && target.rackId === ctx.sourceRackId;
        targetHost.innerHTML = this._rackSideCard(
            'ארון יעד',
            `${this._escapeHtml(targetName)} · ${targetSite} · ${targetLimit}U`,
            this._buildRackPreviewHTML(targetItems, targetLimit, target.rackId, {
                rowHeight: 12,
                highlight: sameRack ? {
                    start: ctx.sourcePosition,
                    size: ctx.sourceSize,
                    name: ctx.equipment
                } : null,
                ignoreHighlightOnTarget: sameRack && ctx.removeFromSource,
                ghost: {
                    start: target.position,
                    size: target.size,
                    name: target.name || ctx.equipment
                }
            }),
            '#7c3aed'
        );
        this._scrollRackPreviewToFocus(targetHost);
    }

    _scrollRackPreviewToFocus(host) {
        if (!host) return;
        const focus = host.querySelector('[style*="outline:2px solid #f59e0b"]')
            || host.querySelector('[style*="background: #ede9fe"]')
            || host.querySelector('[style*="background: #fee2e2"]')
            || host.querySelector('[title]');
        focus?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }

    /**
     * בניית טבלת ציודים לתצוגה מקדימה
     */
    _buildEquipmentPreviewTable(items) {
        if (items.length === 0) {
            return `<div style="text-align:center; padding:20px; color:#888;">
                אין ציודים
            </div>`;
        }

        const typeLabels = {
            server: 'שרת', switch: 'מתג',
            storage: 'אחסון', other: 'אחר'
        };
        const typeColors = {
            server:  '#d4edda', switch:  '#cce5ff',
            storage: '#fff3cd', other:   '#e2e3e5'
        };

        // מיון לפי מיקום U יורד
        const sorted = [...items].sort((a, b) => {
            const pa = a.startPosition || a.StartPosition || 0;
            const pb = b.startPosition || b.StartPosition || 0;
            return pb - pa;
        });

        const rows = sorted.map((item, idx) => {
            const start  = item.startPosition || item.StartPosition || 0;
            const size   = item.sizeUnits     || item.SizeUnits     || 1;
            const name   = item.equipment     || item.Equipment     || '';
            const type   = item.type          || item.Type          || 'other';
            const end    = start + size - 1;
            const label  = typeLabels[type]   || 'אחר';
            const bg     = typeColors[type]   || '#e2e3e5';
            const rowBg  = idx % 2 === 0 ? 'white' : '#f8f9fa';

            return `
            <tr style="background: ${rowBg};">
                <td style="padding: 7px 10px; border-bottom: 1px solid #dee2e6;
                        font-weight: 600; font-size: 0.88rem;">
                    ${this._escapeHtml(name)}
                </td>
                <td style="padding: 7px 10px; border-bottom: 1px solid #dee2e6;
                        text-align: center; font-size: 0.85rem; white-space: nowrap;">
                    U${end}
                    ${size > 1 ? `<span style="color:#888;">– U${start}</span>` : ''}
                </td>
                <td style="padding: 7px 10px; border-bottom: 1px solid #dee2e6;
                        text-align: center; font-size: 0.82rem;">
                    <span style="
                        background: ${bg};
                        padding: 2px 8px;
                        border-radius: 10px;
                        font-size: 0.78rem;
                    ">${size}U</span>
                </td>
                <td style="padding: 7px 10px; border-bottom: 1px solid #dee2e6;
                        text-align: center;">
                    <span style="
                        background: ${bg};
                        padding: 2px 8px;
                        border-radius: 10px;
                        font-size: 0.78rem;
                    ">${label}</span>
                </td>
            </tr>`;
        }).join('');

        return `
        <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem;">
            <thead>
                <tr style="background: #1d6f42; color: white; position: sticky; top: 0;">
                    <th style="padding: 8px 10px; text-align: right; font-weight: 600;">
                        שם ציוד
                    </th>
                    <th style="padding: 8px 10px; text-align: center; font-weight: 600;">
                        מיקום U
                    </th>
                    <th style="padding: 8px 10px; text-align: center; font-weight: 600;">
                        גודל
                    </th>
                    <th style="padding: 8px 10px; text-align: center; font-weight: 600;">
                        סוג
                    </th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>`;
    }

    /**
     * חישוב סטטיסטיקות לתצוגה מקדימה
     */
    _calcPreviewStats(items) {
        const uLimit  = this.getRackUSize(this.currentRack?.id);
        let usedU     = 0;
        let servers   = 0;
        let switches  = 0;
        let storage   = 0;

        items.forEach(item => {
            const size = item.sizeUnits || item.SizeUnits || 1;
            const type = item.type      || item.Type      || 'other';
            usedU += size;
            if (type === 'server')  servers++;
            if (type === 'switch')  switches++;
            if (type === 'storage') storage++;
        });

        return {
            servers,
            switches,
            storage,
            freeU: Math.max(0, uLimit - usedU)
        };
    }

    /**
     * בניית כרטיס סטטיסטיקה
     */
    _buildStatCard(value, label, icon, color, bg) {
        return `
        <div style="
            background: ${bg};
            border: 1px solid ${color}33;
            border-radius: 8px;
            padding: 10px;
            text-align: center;
        ">
            <div style="
                font-size: 1.5rem;
                font-weight: 700;
                color: ${color};
                line-height: 1;
            ">${value}</div>
            <div style="
                font-size: 0.75rem;
                color: ${color};
                margin-top: 4px;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 4px;
            ">
                <i class="fas ${icon}"></i>
                ${label}
            </div>
        </div>`;
    }

    /**
     * חזרה למודל ההעלאה
     */
    _backToUploadModal() {
        document.getElementById('rackExcelPreviewModal')?.remove();
        this._showRackExcelUploadModal();
    }

    /**
     * אישור ושמירת הציודים לאחר תצוגה מקדימה
     */
    async _confirmSaveRackExcel() {
        const data = this._pendingPreviewData;
        if (!data) return;

        const btn = document.querySelector(
            '#rackExcelPreviewModal .btn-primary:last-child');

        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> שומר...';
        }

        try {
            const formData = new FormData();
            formData.append('file', this._pendingRackExcelFile);
            formData.append('rackId', this.currentRack.id);
            formData.append('dataCenterType', this.currentDataCenter);
            formData.append('saveNow', 'true'); // ← שלב 2: שמור

            const response = await fetch('/DataCenter/UploadRackExcel', {
                method: 'POST',
                body: formData
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const result = await response.json();

            if (!result.success)
                throw new Error(result.error || 'שגיאה בשמירה');

            // ── עדכון קאש מקומי ──
            if (!this.racksData[this.currentDataCenter])
                this.racksData[this.currentDataCenter] = {};

            this.racksData[this.currentDataCenter][this.currentRack.id] =
                this.normalizeEquipmentList(result.equipment || []);
            if (typeof this.indexRackSizes === 'function') {
                this.indexRackSizes();
            }

            // ── סגירה וניקוי ──
            document.getElementById('rackExcelPreviewModal')?.remove();
            this._pendingRackExcelFile = null;
            this._pendingPreviewData   = null;

            this._notify(
                `הארון עודכן בהצלחה! נשמרו ${result.count} ציודים.`,
                'success');

            // ── רענון תצוגת הארון ──
            await this.showRackDetails(this.currentRack.id);

        } catch (error) {
            console.error('Error saving rack Excel:', error);
            this._notify(`שגיאה בשמירה: ${error.message}`, 'error');

            if (btn) {
                btn.disabled = false;
                btn.innerHTML =
                    `<i class="fas fa-save"></i> אשר ושמור ${data.count} ציודים`;
            }
        }
    }

    /**
    * הצגת פרטי ארון עם סימון ציוד שמתאים לחיפוש
    * @param {string} rackId - מזהה הארון
    */
    async showRackDetails(rackId) {
        this.createDataCenterModal();
        this.createRackDetailsModal();
        const rackContainerEl = document.getElementById('rackContainer');
        const rackTitleEl = document.getElementById('rackTitle');
        const rackModalEl = document.getElementById('rackDetailsModal');
        if (!rackContainerEl || !rackTitleEl || !rackModalEl) {
            this._notify('לא ניתן לפתוח את תצוגת הארון', 'error');
            return;
        }

        rackContainerEl.innerHTML = '<div class="loading-spinner"><i class="fas fa-spinner fa-spin"></i><span>טוען נתונים...</span></div>';
        const location = this.getRackLocationLabel(rackId);
        const openedU = this.getRackUSize(rackId);
        const sizeNote = openedU ? ` · ${openedU}U` : '';
        const rowNote = location.rowLabel ? ` · ${location.rowLabel}` : '';
        rackTitleEl.textContent =
            `ארון ${location.rackName}${sizeNote}${rowNote} - באתר ${location.siteName}`;
        rackModalEl.style.display = 'flex';

        try {
            // טעינת נתוני הארון
            const rackData = await this.loadRackData(rackId);
            this.currentRack = { id: rackId, data: rackData };

            // קבלת מונח החיפוש הנוכחי
            const searchTerm = document.getElementById('dataCenterSearchInput')?.value.trim().toLowerCase() || '';

            // יצירת HTML עם סימון ציוד שמתאים לחיפוש
            const rackHTML = this.generateRackHTML(rackId, rackData, searchTerm);

            // עדכון תוכן המודל
            document.getElementById('rackContainer').innerHTML = rackHTML;

            // הוספת מאזיני אירועים לפריטי ציוד
            this.setupEquipmentEventListeners();

            // בדיקת הרשאת עריכה
            if (this.canEdit) {
                // הוספת כפתור להוספת ציוד חדש
                this.addEquipmentAddButton();

                // הוסף כפתור העתקת ארון
                this.addCopyRackButton();

                // הוספת אירועי לחיצה ימנית לפריטי ציוד
                this.setupEquipmentContextMenu();
            }

            // *** טעינת אינדיקטורים - await כדי שה-DOM יהיה מוכן ***
            await Promise.all([
                this.loadEquipmentConnectionsIndicators(rackId),
                this.loadEquipmentCompletionIndicators(rackId)
            ]);

            // טעינת מטריקות נוכחיות של הארון
            try {
                const metricsL = await this.getCurrentRackMetrics(rackId, "L");
                const metricsR = await this.getCurrentRackMetrics(rackId, "R");

                const rightPanel = document.getElementById('metricsRightPanel');
                const leftPanel = document.getElementById('metricsLeftPanel');

                // ניקוי פאנלים קודמים
                if (rightPanel) rightPanel.innerHTML = '';
                if (leftPanel) leftPanel.innerHTML = '';

                if (!metricsL.success && metricsL.error?.includes("A connection attempt failed")) {
                    const errorText = await metricsL.error;
                    document.getElementById('metricsLeftPanel').innerHTML =
                        '<div class="error-message"><i class="fas fa-exclamation-triangle"></i>שגיאה בטעינת נתוני חשמל וטמפרטורה</div>';
                    console.error(`HTTP error! message: ${errorText}`);
                }
                if (!metricsR.success && metricsL.error?.includes("A connection attempt failed")) {
                    const errorText = await metricsR.error;
                    document.getElementById('metricsRightPanel').innerHTML =
                        '<div class="error-message"><i class="fas fa-exclamation-triangle"></i>שגיאה בטעינת נתוני חשמל וטמפרטורה</div>';
                    console.error(`HTTP error! message: ${errorText}`);
                }

                // צד ימין (R) - מוצג מימין לארון
                if (rightPanel && metricsR.success &&
                    (metricsR.currentPower || metricsR.currentTemperature)) {

                    const tempThresholdR = this.getTemperatureThreshold(metricsR.currentTemperature);
                    const borderColorR = tempThresholdR.borderColor;

                    rightPanel.innerHTML = `
            <div onclick="dataCenterManager.showDetailedMetrics('${rackId}')"
                style="
                border: 2px solid ${borderColorR};
                border-radius: 8px;
                padding: 10px;
                background: #fafafa;
                height: 100%;
                box-sizing: border-box;
                cursor: pointer;
                transition: box-shadow 0.2s ease, transform 0.1s ease;
             "
             onmouseover="this.style.boxShadow='0 4px 12px rgba(0,0,0,0.15)'; this.style.transform='scale(1.01)';"
             onmouseout="this.style.boxShadow='none'; this.style.transform='scale(1)';"
        >
                <h4 style="
                    text-align: center;
                    margin: 0 0 10px 0;
                    font-size: 0.85rem;
                    color: #333;
                    border-bottom: 2px solid ${borderColorR};
                    padding-bottom: 6px;
                ">
                    <i class="fas fa-plug" style="color:${borderColorR};"></i> צד ימין (R)
                </h4>
                ${this.generateMetricsHTML(metricsR)}
                <div style="text-align:center; margin-top:10px;">
                    <button class="btn-primary" style="font-size:0.95rem; padding:6px 10px;"
                            onclick="event.stopPropagation(); dataCenterManager.showDetailedMetrics('${rackId}')">
                        <i class="fas fa-chart-line"></i> גרף
                    </button>
                </div>
            </div>`;
                }

                // צד שמאל (L) - מוצג משמאל לארון
                if (leftPanel && metricsL.success &&
                    (metricsL.currentPower || metricsL.currentTemperature)) {

                    const tempThresholdL = this.getTemperatureThreshold(metricsL.currentTemperature);
                    const borderColorL = tempThresholdL.borderColor;

                    leftPanel.innerHTML = `
        <div onclick="dataCenterManager.showDetailedMetrics('${rackId}')"
             style="
                border: 2px solid ${borderColorL};
                border-radius: 8px;
                padding: 10px;
                background: #fafafa;
                height: 100%;
                box-sizing: border-box;
                cursor: pointer;
                transition: box-shadow 0.2s ease, transform 0.1s ease;
             "
             onmouseover="this.style.boxShadow='0 4px 12px rgba(0,0,0,0.15)'; this.style.transform='scale(1.01)';"
             onmouseout="this.style.boxShadow='none'; this.style.transform='scale(1)';"
        >
            <h4 style="
                text-align: center;
                margin: 0 0 10px 0;
                font-size: 0.85rem;
                color: #333;
                border-bottom: 2px solid ${borderColorL};
                padding-bottom: 6px;
            ">
                <i class="fas fa-plug" style="color:${borderColorL};"></i> צד שמאל (L)
            </h4>
            ${this.generateMetricsHTML(metricsL)}
            <div style="text-align:center; margin-top:10px;">
                <button class="btn-primary" style="font-size:0.95rem; padding:6px 10px;"
                        onclick="event.stopPropagation(); dataCenterManager.showDetailedMetrics('${rackId}')">
                    <i class="fas fa-chart-line"></i> גרף
                </button>
            </div>
        </div>`;
                }

            } catch (error) {
                console.warn('Could not load rack metrics:', error);
                // אם יש שגיאה בטעינת המטריקות, נמשיך בלעדיהן
            }
        } catch (error) {
            console.error('Error loading rack data:', error);
            document.getElementById('rackContainer').innerHTML =
                '<div class="error-message"><i class="fas fa-exclamation-triangle"></i> שגיאה בטעינת נתוני הארון</div>';
        }
    }

    /**
     * סינון נתונים לפי טווח זמן
     * @param {Array} data - נתוני המטריקות
     * @param {number} minutes - מספר דקות לסינון
     * @returns {Array} - נתונים מסוננים
     */
    filterDataByTimeRange(data, minutes) {
        if (!data || !Array.isArray(data) || data.length === 0) {
            return [];
        }

        const now = Math.floor(Date.now() / 1000); // זמן נוכחי בשניות
        const cutoffTime = now - (minutes * 60); // זמן התחלתי לסינון

        return data.filter(point => point.timestamp >= cutoffTime);
    }

    /**
    * עדכון טווח הזמן בגרפים
    */
    updateChartsTimeRange() {
        try {
            const timeRangeSelector = document.getElementById('timeRangeSelector');
            if (!timeRangeSelector) {
                console.warn('Time range selector not found');
                return;
            }

            if (!this.currentMetricsData) {
                console.warn('No metrics data available');
                return;
            }

            const selectedMinutes = parseInt(timeRangeSelector.value);
            if (isNaN(selectedMinutes)) {
                console.warn('Invalid time range value');
                return;
            }

            // מחיקת הגרפים הקיימים
            const chartElements = document.querySelectorAll('.chart-container canvas');
            chartElements.forEach(canvas => {
                if (canvas.chart) {
                    canvas.chart.destroy();
                }
            });

            // בדיקה שיש נתונים לצד שמאל
            if (this.currentMetricsData.L && this.currentMetricsData.L.success) {
                const leftSideElement = document.querySelector('.left-side');
                if (leftSideElement) {
                    const chartSections = leftSideElement.querySelectorAll('.chart-section');
                    if (chartSections.length >= 2) {
                        // *** תיקון: chartSections[0] = טמפרטורה, chartSections[1] = חשמל ***
                        const tempChartElement = chartSections[0].querySelector('canvas');
                        const powerChartElement = chartSections[1].querySelector('canvas');

                        if (tempChartElement && tempChartElement.id) {
                            const filteredTempData = this.filterDataByTimeRange(
                                this.currentMetricsData.L.temperatureData || [],
                                selectedMinutes
                            );
                            this.createMetricsChart(
                                tempChartElement.id,
                                filteredTempData,
                                'טמפרטורה (°C)',
                                'rgb(54, 162, 235)'
                            );
                        }

                        if (powerChartElement && powerChartElement.id) {
                            const filteredPowerData = this.filterDataByTimeRange(
                                this.currentMetricsData.L.powerData || [],
                                selectedMinutes
                            );
                            this.createMetricsChart(
                                powerChartElement.id,
                                filteredPowerData,
                                'צריכת חשמל (W)',
                                'rgb(255, 99, 132)'
                            );
                        }
                    }
                }
            }

            // בדיקה שיש נתונים לצד ימין
            if (this.currentMetricsData.R && this.currentMetricsData.R.success) {
                const rightSideElement = document.querySelector('.right-side');
                if (rightSideElement) {
                    const chartSections = rightSideElement.querySelectorAll('.chart-section');
                    if (chartSections.length >= 2) {
                        // *** תיקון: chartSections[0] = טמפרטורה, chartSections[1] = חשמל ***
                        const tempChartElement = chartSections[0].querySelector('canvas');
                        const powerChartElement = chartSections[1].querySelector('canvas');

                        if (tempChartElement && tempChartElement.id) {
                            const filteredTempData = this.filterDataByTimeRange(
                                this.currentMetricsData.R.temperatureData || [],
                                selectedMinutes
                            );
                            this.createMetricsChart(
                                tempChartElement.id,
                                filteredTempData,
                                'טמפרטורה (°C)',
                                'rgb(54, 162, 235)'
                            );
                        }

                        if (powerChartElement && powerChartElement.id) {
                            const filteredPowerData = this.filterDataByTimeRange(
                                this.currentMetricsData.R.powerData || [],
                                selectedMinutes
                            );
                            this.createMetricsChart(
                                powerChartElement.id,
                                filteredPowerData,
                                'צריכת חשמל (W)',
                                'rgb(255, 99, 132)'
                            );
                        }
                    }
                }
            }

        } catch (error) {
            console.error('Error updating charts time range:', error);
            this._notify('שגיאה בעדכון טווח הזמן בגרפים', 'error');
        }
    }

    /**
    * הוספת אירועי לחיצה ימנית לפריטי ציוד
    */
    setupEquipmentContextMenu() {
        const equipmentItems = document.querySelectorAll('.equipment-item');
        equipmentItems.forEach(item => {
            // וודא שיש לנו את כל הערכים הנדרשים
            const position = parseInt(item.getAttribute('data-position')) || 0;
            const equipment = item.querySelector('.model-name')?.textContent || 'ציוד לא ידוע';

            // חילוץ גודל הציוד מהקלאסים
            let sizeUnits = 1; // ברירת מחדל
            const sizeClass = Array.from(item.classList).find(cls => cls.startsWith('size-'));
            if (sizeClass) {
                sizeUnits = parseInt(sizeClass.replace('size-', '')) || 1;
            }

            // הוספת אירוע לחיצה ימנית
            item.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                this.showEquipmentActions(event, item);
            });

            // הוספת כפתור פעולות בתוך פריט הציוד
            const actionsButton = document.createElement('button');
            actionsButton.className = 'equipment-actions-button';
            actionsButton.innerHTML = '<i class="fas fa-ellipsis-v"></i>';
            actionsButton.onclick = (event) => {
                event.stopPropagation();
                this.showEquipmentActions(event, item);
            };

            // וודא שהכפתור נוסף רק פעם אחת
            if (!item.querySelector('.equipment-actions-button')) {
                item.appendChild(actionsButton);
            }
        });
    }

    /**
    * יצירת HTML לתצוגת ארון עם סימון ציוד שמתאים לחיפוש
    * @param {string} rackId - מזהה הארון
    * @param {Array} rackData - נתוני הארון
    * @param {string} searchTerm - מונח החיפוש
    * @returns {string} - קוד HTML
    */
    getRackUSize(rackId) {
        const known = this._rackUSizeById && rackId ? this._rackUSizeById[rackId] : 0;
        return known || 42;
    }

    normalizeEquipmentItem(item) {
        if (!item || typeof item !== 'object') return item;
        const startPosition = Number(
            item.startPosition ?? item.StartPosition ?? 0) || 0;
        const sizeUnits = Number(
            item.size_units ?? item.sizeUnits ?? item.SizeUnits ?? 1) || 1;
        const equipment = item.equipment ?? item.Equipment ?? '';
        const type = item.type ?? item.Type ?? 'other';
        return {
            ...item,
            startPosition,
            StartPosition: startPosition,
            size_units: sizeUnits,
            sizeUnits,
            SizeUnits: sizeUnits,
            equipment,
            Equipment: equipment,
            type,
            Type: type
        };
    }

    normalizeEquipmentList(list) {
        return (Array.isArray(list) ? list : [])
            .map(item => this.normalizeEquipmentItem(item));
    }

    normalizeRacksMap(racksMap) {
        const normalized = {};
        Object.entries(racksMap || {}).forEach(([rackId, items]) => {
            normalized[rackId] = this.normalizeEquipmentList(items);
        });
        return normalized;
    }

    getRackName(rackId) {
        if (!rackId) return '';
        const known = this._rackNameById && this._rackNameById[rackId];
        if (known) return known;
        if (typeof this._getRackDisplayName === 'function') {
            const fromLayout = this._getRackDisplayName(
                this.currentDataCenter, rackId);
            if (fromLayout && fromLayout !== rackId) return fromLayout;
        }
        return rackId;
    }

    getRackLocationLabel(rackId) {
        const rackName = this.getRackName(rackId);
        const siteName = this.getDataCenterDisplayName(
            this.currentDataCenter, rackId);
        const rooms = [
            ...(Array.isArray(this.layoutRooms) ? this.layoutRooms : []),
            ...Object.values(this._layoutRooms || {})
        ];
        const roomId = (this.currentDataCenter || '').startsWith('layout:')
            ? this.currentDataCenter.slice('layout:'.length)
            : '';
        const room = rooms.find(r => r && String(r.id) === String(roomId));
        if (room) {
            for (const row of (room.rows || [])) {
                const rack = (row.racks || []).find(
                    r => String(r.id) === String(rackId));
                if (rack) {
                    const rowIndex = row.index || 1;
                    const rowMark = rowIndex >= 1 && rowIndex <= 26
                        ? String.fromCharCode(64 + rowIndex)
                        : `R${rowIndex}`;
                    return {
                        rackName,
                        siteName: room.siteName || siteName,
                        rowLabel: `שורה ${rowMark}`,
                        identifier: rackId
                    };
                }
            }
        }
        return {
            rackName,
            siteName,
            rowLabel: '',
            identifier: rackId
        };
    }

    getAllRackIdsForDC(dcType) {
        const ids = new Set(Object.keys(this.racksData?.[dcType] || {}));
        if (dcType && String(dcType).startsWith('layout:')) {
            const roomId = String(dcType).slice('layout:'.length);
            const room = this._layoutRooms?.[roomId]
                || (this.layoutRooms || []).find(r => r.id === roomId);
            (room?.rows || []).forEach(row => {
                (row.racks || []).forEach(rack => {
                    if (rack?.id) ids.add(rack.id);
                });
            });
            (room?._sortedRackIds || []).forEach(id => ids.add(id));
        }
        return Array.from(ids);
    }

    syncLayoutCaches(rooms) {
        const list = Array.isArray(rooms) ? rooms : [];
        this.layoutRooms = list;
        this._layoutRooms = this._layoutRooms || {};
        if (!this._rackNameById) this._rackNameById = {};
        if (!this._rackUSizeById) this._rackUSizeById = {};

        list.forEach(room => {
            if (!room?.id) return;
            this._layoutRooms[room.id] = room;
            const dcKey = `layout:${room.id}`;
            if (!this.racksData[dcKey]) this.racksData[dcKey] = {};

            const allRacks = [];
            (room.rows || []).forEach(row => {
                (row.racks || []).forEach(rack => {
                    if (!rack?.id) return;
                    allRacks.push({ rack, row });
                    if (!this.racksData[dcKey][rack.id]) {
                        this.racksData[dcKey][rack.id] = [];
                    }
                    const display = typeof this.rackDisplayName === 'function'
                        ? this.rackDisplayName(row, rack)
                        : (rack.label || rack.name || rack.id);
                    this._rackNameById[rack.id] = display;
                    this._rackUSizeById[rack.id] = rack.uSize || 42;
                });
            });

            allRacks.sort((a, b) => {
                const nameA = (this._rackNameById[a.rack.id] || a.rack.id).trim();
                const nameB = (this._rackNameById[b.rack.id] || b.rack.id).trim();
                return nameA.localeCompare(nameB, 'he', {
                    numeric: true, sensitivity: 'base'
                });
            });
            this._layoutRooms[room.id]._sortedRackIds =
                allRacks.map(entry => entry.rack.id);
        });

        if (typeof this.indexRackSizes === 'function') {
            this.indexRackSizes();
        }
        return this._layoutRooms;
    }

    rackShellAttrs(rackId) {
        const uSize = this.getRackUSize(rackId);
        const name = this.getRackName(rackId);
        const named = !!(this._rackNameById && this._rackNameById[rackId]);
        const isLayout = named
            || (this.currentDataCenter || '').startsWith('layout:');
        const header = isLayout && uSize !== 42 ? `${name} · ${uSize}U` : name;
        if (!isLayout || uSize === 42) {
            return { uSize, header, unitsAttr: '', unitsClass: '', numbers: '', layout: isLayout };
        }
        const height = Math.round(630 * uSize / 42);
        const numbers = Array.from({ length: uSize }, (_, i) => `<span>${uSize - i}</span>`).join('');
        return {
            uSize,
            header,
            unitsAttr: ` data-u-size="${uSize}" style="height:${height}px;--rack-u:${uSize};--unit-height:calc(100% / ${uSize});"`,
            unitsClass: ' u-sized',
            numbers,
            layout: true
        };
    }

    generateRackHTML(rackId, rackData, searchTerm = '') {
        const shell = this.rackShellAttrs(rackId);
        const layoutClass = shell.layout ? ' layout-rack' : '';
        if (!rackData || rackData.length === 0) {
            const emptyNote = shell.layout
                ? ''
                : `<div class="empty-rack-message">
                        <i class="fas fa-info-circle"></i><br>אין נתונים
                    </div>`;
            return `
        <div class="rack-container${layoutClass}" data-rack-id="${this._escapeHtml(rackId, true)}">
            <div class="rack-header" data-rack-id="${this._escapeHtml(rackId, true)}">${shell.header}</div>
            <div class="rack-units${shell.unitsClass}"${shell.unitsAttr}>
                <div class="unit-numbers">${shell.numbers}</div>
                <div class="equipment-container">${emptyNote}</div>
            </div>
        </div>`;
        }

        let html = `
    <div class="rack-container${layoutClass}" data-rack-id="${this._escapeHtml(rackId, true)}">
        <div class="rack-header" data-rack-id="${this._escapeHtml(rackId, true)}">${shell.header}</div>
        <div class="rack-units${shell.unitsClass}"${shell.unitsAttr}>
            <div class="unit-numbers">${shell.numbers}</div>
            <div class="equipment-container">`;

        // Add equipment items with search highlighting and make them clickable
        this.normalizeEquipmentList(rackData).forEach(item => {
            // startPosition = U תחתון (כפי שנשמר בשרת)
            const startPosition = item.startPosition || 0;
            const sizeUnits = item.size_units || 1;

            // topPosition = U עליון (לצורך CSS class)
            const topPosition = startPosition + sizeUnits - 1;
            const equipmentType = item.type || item.Type || 'other';
            const equipmentName = item.equipment || item.Equipment || 'ציוד לא ידוע';

            // גודל פונט דינמי לפי גודל ציוד
            const fontSize = sizeUnits <= 1 ? '9px' :
                sizeUnits <= 3 ? '10px' : '14px';

            const isMatch = searchTerm && equipmentName &&
                equipmentName.toLowerCase().includes(searchTerm.toLowerCase());

            const highlightClass = isMatch ? 'search-highlight-equipment' : '';
            const posStyle = shell.uSize === 42
                ? ''
                : ` style="top:${((shell.uSize - topPosition) / shell.uSize) * 100}%;height:${(sizeUnits / shell.uSize) * 100}%;"`;

            html += `
        <div class="equipment-item pos-${topPosition} size-${sizeUnits} 
                    type-${equipmentType} ${highlightClass} clickable-equipment"
             data-position="${startPosition}"
             title="${equipmentName}"${posStyle}>
            <div class="equipment-info">
                <div class="model-name" 
                     style="font-size: ${fontSize};" 
                     title="${equipmentName}">${equipmentName}</div>
            </div>
        </div>`;
        });

        html += `
            </div>
        </div>
    </div>`;

        return html;
    }

    /**
    * הצגת כל הארונות
    */
    showAllRacks() {
        this.createAllRacksModal();
        const container = document.getElementById('allRacksContainer');
        container.innerHTML = '<div class="loading-spinner"><i class="fas fa-spinner fa-spin"></i><span>טוען נתונים...</span></div>';
        document.getElementById('allRacksModal').style.display = 'flex';

        // *** טען נתונים אסינכרונית ***
        this._loadAllRacksAndDisplay(container);
    }

    async _loadAllRacksAndDisplay(container) {
        try {
            let racksToShow = {};

            if (this.currentDataCenter && this.racksData[this.currentDataCenter]) {
                racksToShow = this.racksData[this.currentDataCenter];
            } else {
                for (const dcType in this.racksData) {
                    if (this.racksData[dcType] &&
                        Object.keys(this.racksData[dcType]).length > 0) {
                        Object.assign(racksToShow, this.racksData[dcType]);
                    }
                }
            }

            if (this.currentDataCenter?.startsWith('layout:')) {
                this.getAllRackIdsForDC(this.currentDataCenter).forEach(rackId => {
                    if (!racksToShow[rackId]) racksToShow[rackId] = [];
                    if (!this.racksData[this.currentDataCenter]) {
                        this.racksData[this.currentDataCenter] = {};
                    }
                    if (!this.racksData[this.currentDataCenter][rackId]) {
                        this.racksData[this.currentDataCenter][rackId] = [];
                    }
                });
            }

            // *** תיקון: טען ארונות שעדיין ריקים ***
            const emptyRackIds = Object.keys(racksToShow)
                .filter(rackId => !racksToShow[rackId] || racksToShow[rackId].length === 0);

            if (emptyRackIds.length > 0) {
                // טעינה במקביל עם הגבלה
                const BATCH_SIZE = 10;
                for (let i = 0; i < emptyRackIds.length; i += BATCH_SIZE) {
                    const batch = emptyRackIds.slice(i, i + BATCH_SIZE);
                    await Promise.allSettled(
                        batch.map(async rackId => {
                            try {
                                const response = await fetch(
                                    `/DataCenter/GetRackDetails?rackId=${encodeURIComponent(rackId)}&dataCenterType=${this.currentDataCenter}`
                                );
                                if (response.ok) {
                                    const data = await response.json();
                                    if (data.success && data.rackData) {
                                        if (!this.racksData[this.currentDataCenter]) {
                                            this.racksData[this.currentDataCenter] = {};
                                        }
                                        const normalized = this.normalizeEquipmentList(data.rackData);
                                        this.racksData[this.currentDataCenter][rackId] = normalized;
                                        racksToShow[rackId] = normalized;
                                    }
                                }
                            } catch (e) {
                                // דלג על ארונות שנכשלו
                            }
                        })
                    );
                }
            }

            // *** המשך עם הקוד הקיים לבניית HTML ***
            const rackIds = Object.keys(racksToShow).sort();

            if (rackIds.length === 0) {
                container.innerHTML = '<div class="info-message">אין ארונות זמינים</div>';
                return;
            }

            const titleEl = document.getElementById('allRacksTitle');
            if (titleEl) {
                titleEl.textContent = this.currentDataCenter
                    ? this._getDCDisplayName(this.currentDataCenter)
                    : 'כל החדרים';
            }

            // ── חלוקה לקבוצות ──
            const groups = {};
            const isDynamic = this.currentDataCenter?.startsWith('layout:');

            if (isDynamic) {
                const roomId   = this.currentDataCenter.slice('layout:'.length);
                const roomData = this._layoutRooms?.[roomId];

                if (roomData && Array.isArray(roomData.rows)) {
                    roomData.rows.forEach((row, rowIndex) => {
                        const rowKey = row.name || `${row.index || (rowIndex + 1)}`;
                        if (!groups[rowKey]) groups[rowKey] = [];

                        if (Array.isArray(row.racks)) {
                            row.racks
                                .slice()
                                .sort((a, b) => (a.positionIndex || 0) - (b.positionIndex || 0))
                                .forEach(rack => {
                                    if (rack.id) groups[rowKey].push(rack.id);
                                });
                        }
                    });

                    // ארונות שלא שובצו לשורה
                    const assigned = new Set(Object.values(groups).flat());
                    const unassigned = rackIds.filter(id => !assigned.has(id));
                    if (unassigned.length > 0) {
                        groups['אחר'] = unassigned;
                    }
                } else {
                    groups['כל הארונות'] = rackIds;
                }
            } else {
                rackIds.forEach(rackId => {
                    const groupKey = rackId.includes('-')
                        ? rackId.split('-')[0]
                        : rackId.charAt(0);
                    if (!groups[groupKey]) groups[groupKey] = [];
                    groups[groupKey].push(rackId);
                });
            }

            let html = '';

            Object.keys(groups).forEach(groupKey => {
                const racksInGroup = groups[groupKey];
                if (!racksInGroup || racksInGroup.length === 0) return;

                const racksPerRow = Math.max(1, racksInGroup.length);

                html += `
                    <div class="row-separator" style="
                        width: 100%;
                        margin: 20px 0 10px 0;
                        font-weight: bold;
                        border-bottom: 1px solid #ccc;
                        font-size: 1.1rem;
                        color: #333;
                    ">
                        שורה ${groupKey}
                    </div>
                    <div class="all-racks-grid" style="
                        display: grid;
                        grid-template-columns: repeat(${racksPerRow}, minmax(140px, 1fr));
                        gap: 8px;
                        width: 100%;
                        align-items: start;
                        overflow-x: auto;
                    ">`;

                racksInGroup.forEach(rackId => {
                    const rackData    = racksToShow[rackId] || [];
                    const displayName = this.getRackName(rackId);

                    html += `
                        <div class="rack-container-wrapper" style="
                            width: 100%;
                            overflow: hidden;
                        ">
                            ${this.generateRackHTML(rackId, rackData)}
                        </div>`;
                });

                html += '</div>';
            });

            container.innerHTML = html;

            // ── מאזיני אירועים ──
            const allEquipmentItems =
                container.querySelectorAll('.equipment-item');

            allEquipmentItems.forEach(item => {
                item.addEventListener('click', (event) => {
                    event.stopPropagation();

                    const equipmentName =
                        item.querySelector('.model-name')?.textContent?.trim();

                    // *** תיקון: מצא את ה-rackId לפי data-rack-id על הארון ***
                    const rackContainer = item.closest('.rack-container');
                    const rackId        = rackContainer?.getAttribute('data-rack-id')
                        || rackContainer?.querySelector('.rack-header')
                            ?.getAttribute('data-rack-id');

                    const startPosition = parseInt(
                        item.getAttribute('data-position') ||
                        item.classList.toString()
                            .match(/pos-(\d+)/)?.[1] || 0
                    );

                    if (rackId && equipmentName && startPosition > 0) {
                        this.showEquipmentConnectionsModal(
                            equipmentName, rackId, startPosition);
                    }
                });
            });
        } catch (error) {
            console.error('Error loading all racks:', error);
            container.innerHTML = `<div class="error-message">שגיאה: ${error.message}</div>`;
        }
    }

    showGlobalLoader(text) {
        let loader = document.getElementById('print-loader');
        if (!loader) {
            loader = document.createElement('div');
            loader.id = 'print-loader';
            loader.innerHTML = `
            <div style="position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.7);
                        display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:9999;color:white;font-family:Arial;">
                <div class="spinner" style="border:4px solid #f3f3f3;border-top:4px solid #3498db;border-radius:50%;width:40px;height:40px;animation:spin 1s linear infinite;"></div>
                <p id="loader-text" style="margin-top:15px;font-size:18px;">${text}</p>
                <style>@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
            </div>`;
            document.body.appendChild(loader);
        } else {
            document.getElementById('loader-text').innerText = text;
        }
    }

    hideGlobalLoader() {
        const loader = document.getElementById('print-loader');
        if (loader) loader.remove();
    }

    /**
    * ייצוא נתוני הארונות לקובץ אקסל
    */
    exportToExcel() {
        if (!this.currentDataCenter || !this.racksData[this.currentDataCenter]) {
            this._notify('אין נתונים זמינים לייצוא', 'error');
            return;
        }

        this.showGlobalLoader('מכין קובץ אקסל...');

        // טעינת ספריית ExcelJS
        if (typeof ExcelJS === 'undefined') {
            // טען את שתי הספריות הנדרשות
            const script1 = document.createElement('script');
            script1.src = '/lib/xlsx/exceljs.min.js';

            const script2 = document.createElement('script');
            script2.src = '/lib/xlsx/FileSaver.min.js';

            script1.onload = () => {
                document.head.appendChild(script2);
            };

            script2.onload = () => {
                this.generateStyledExcelFile();
            };

            script1.onerror = script2.onerror = (error) => {
                console.error('Failed to load library:', error);
                this.hideGlobalLoader();
                this._notify('שגיאה בטעינת ספריות נדרשות', 'error');
            };

            document.head.appendChild(script1);
        } else {
            this.generateStyledExcelFile();
        }
    }

    /**
    * יצירת קובץ אקסל מעוצב בדומה למקור
    */
    async generateStyledExcelFile() {
        try {
            const workbook = new ExcelJS.Workbook();
            workbook.creator = 'NOC Portal';
            workbook.created = new Date();

            const sheetName = this._getDCDisplayName(this.currentDataCenter)
                .substring(0, 31);
            const worksheet = workbook.addWorksheet(sheetName);

            const rackIds = Object.keys(
                this.racksData[this.currentDataCenter]
            ).sort();

            // ── קבוצות ארונות ──
            const rackGroups = {};

            const isDynamic = this.currentDataCenter?.startsWith('layout:');

            if (isDynamic) {
                // ── אתר דינמי: קבץ לפי שורות מה-layout ──
                const roomId   = this.currentDataCenter.slice('layout:'.length);
                const roomData = this._layoutRooms?.[roomId];

                if (roomData && Array.isArray(roomData.rows)) {
                    roomData.rows.forEach((row, rowIndex) => {
                        const rowKey = row.name || `שורה ${rowIndex + 1}`;
                        if (!rackGroups[rowKey]) rackGroups[rowKey] = [];

                        if (Array.isArray(row.racks)) {
                            row.racks.forEach(rack => {
                                if (rack.id && rackIds.includes(rack.id)) {
                                    rackGroups[rowKey].push(rack.id);
                                }
                            });
                        }
                    });

                    // ארונות שלא שובצו לשורה
                    const assigned = new Set(Object.values(rackGroups).flat());
                    const unassigned = rackIds.filter(id => !assigned.has(id));
                    if (unassigned.length > 0) {
                        rackGroups['אחר'] = unassigned;
                    }
                } else {
                    rackGroups['כל הארונות'] = rackIds;
                }
            } else {
                // ── אתר קלאסי: קבץ לפי קידומת ──
                rackIds.forEach(rackId => {
                    const prefix = rackId.includes('-')
                        ? rackId.split('-')[0]
                        : rackId.charAt(0);
                    if (!rackGroups[prefix]) rackGroups[prefix] = [];
                    rackGroups[prefix].push(rackId);
                });
            }

            const groupPrefixes = Object.keys(rackGroups).sort();
            // מיון אחיד של הארונות לפי שם התצוגה
            groupPrefixes.forEach(prefix => {
                rackGroups[prefix].sort((a, b) => {
                    const nameA = (this.getRackName(a) || a).trim();
                    const nameB = (this.getRackName(b) || b).trim();

                    return nameA.localeCompare(nameB, 'he', {
                        numeric: true,
                        sensitivity: 'base'
                    });
                });
            });
            // ── שורת כותרת עם שמות תצוגה ──
            const headerRow = [];

            groupPrefixes.forEach((prefix, groupIndex) => {
                const racksInGroup = rackGroups[prefix].sort((a, b) => {
                    const nameA = (this.getRackName(a) || a).trim();
                    const nameB = (this.getRackName(b) || b).trim();
                    return nameA.localeCompare(nameB, 'he', {
                        numeric: true,
                        sensitivity: 'base'
                    });
                });

                racksInGroup.forEach(rackId => {
                    // *** תיקון: שמור שם תצוגה ***
                    const displayName = this.getRackName(rackId);
                    const label = (displayName && displayName !== rackId)
                        ? displayName
                        : rackId;

                    headerRow.push('');     // עמודת U
                    headerRow.push(label);  // ← שם תצוגה במקום ID
                });

                if (groupIndex < groupPrefixes.length - 1) {
                    headerRow.push('');
                }
            });

            // ── מטריצה של ציודים ──
            const rackMatrix = {};
            rackIds.forEach(rackId => {
                rackMatrix[rackId] = {};
                const uLimit = this.getRackUSize(rackId) || 42; // ← דינמי
                for (let u = 1; u <= uLimit; u++) {
                    rackMatrix[rackId][u] = null;
                }
            });

            rackIds.forEach(rackId => {
                const rackData =
                    this.racksData[this.currentDataCenter][rackId] || [];

                rackData.forEach(item => {
                    const uLimit = this.getRackUSize(rackId) || 42; // ← דינמי
                    const startPosition =
                        item.startPosition || item.StartPosition || 0;
                    const equipment =
                        item.equipment || item.Equipment || '';
                    const sizeUnits =
                        item.size_units || item.SizeUnits || 1;
                    const topPosition = startPosition + sizeUnits - 1;

                    for (let i = 0; i < sizeUnits; i++) {
                        const position = startPosition + i;
                        if (position > 0 && position <= uLimit) { 
                            rackMatrix[rackId][position] = {
                                equipment,
                                isStart: position === topPosition,
                                size: sizeUnits
                            };
                        }
                    }
                });
            });

            // ── מיפוי עמודה → rackId ──
            const colToRackId = {};
            let colMapIdx = 1;

            groupPrefixes.forEach((prefix, groupIndex) => {
                const racksInGroup = rackGroups[prefix];
                racksInGroup.forEach(rackId => {
                    colMapIdx++;             // עמודת U
                    colToRackId[colMapIdx] = rackId;
                    colMapIdx++;             // עמודת ארון
                });
                if (groupIndex < groupPrefixes.length - 1) {
                    colMapIdx++;             // עמודת רווח
                }
            });

            // ── נתונים ──
            const data = [headerRow];

            // חשב את ה-U המקסימלי מבין כל הארונות
            const maxU = rackIds.reduce((max, rackId) => {
                return Math.max(max, this.getRackUSize(rackId) || 42);
            }, 42);

            for (let u = maxU; u >= 1; u--) {
                const row = [];

                groupPrefixes.forEach((prefix, groupIndex) => {
                    const racksInGroup = rackGroups[prefix];

                    racksInGroup.forEach(rackId => {
                        row.push(u);
                        const cellData = rackMatrix[rackId][u];
                        row.push(cellData ? (cellData.equipment || '') : '');
                    });

                    if (groupIndex < groupPrefixes.length - 1) {
                        row.push('');
                    }
                });

                data.push(row);
            }

            worksheet.addRows(data);

            // ── גובה שורות ──
            for (let i = 2; i <= data.length; i++) {
                worksheet.getRow(i).height = 15;
            }

            // ── מיפוי סוגי עמודות ──
            const columnTypes = [];
            let colIndex = 1;

            groupPrefixes.forEach((prefix, groupIndex) => {
                const racksInGroup = rackGroups[prefix];
                racksInGroup.forEach(() => {
                    columnTypes[colIndex++] = 'unitNumber';
                    columnTypes[colIndex++] = 'rack';
                });
                if (groupIndex < groupPrefixes.length - 1) {
                    columnTypes[colIndex++] = 'spacer';
                }
            });

            // ── רוחב עמודות ──
            for (let i = 1; i <= columnTypes.length; i++) {
                const type = columnTypes[i];
                if (type === 'unitNumber') worksheet.getColumn(i).width = 2.5;
                else if (type === 'rack')  worksheet.getColumn(i).width = 20;
                else if (type === 'spacer') worksheet.getColumn(i).width = 10;
            }

            // ── עיצוב ──
            const unitHeaderStyle = {
                fill: { type: 'pattern', pattern: 'solid',
                    fgColor: { argb: 'FFFFFFFF' } },
                font: { bold: true, size: 9, color: { argb: 'FF666666' } },
                alignment: { horizontal: 'center', vertical: 'middle' }
            };

            const rackHeaderStyle = {
                fill: { type: 'pattern', pattern: 'solid',
                    fgColor: { argb: 'FFBDD7EE' } },
                font: { bold: true, size: 11 },
                alignment: { horizontal: 'center', vertical: 'middle' }
            };

            const unitNumberStyle = {
                fill: { type: 'pattern', pattern: 'solid',
                    fgColor: { argb: 'FFFFFFFF' } },
                alignment: { horizontal: 'center', vertical: 'middle' },
                font: { size: 8 }
            };

            const lightGrayStyle = {
                fill: { type: 'pattern', pattern: 'solid',
                    fgColor: { argb: 'FFD9D9D9' } },
                alignment: {
                    horizontal: 'center', vertical: 'middle',
                    wrapText: true
                },
                font: { size: 9 }
            };

            const darkGrayStyle = {
                fill: { type: 'pattern', pattern: 'solid',
                    fgColor: { argb: 'FFA6A6A6' } }
            };

            const spacerStyle = {
                fill: { type: 'pattern', pattern: 'solid',
                    fgColor: { argb: 'FFFFFFFF' } }
            };

            // עיצוב שורת כותרת
            worksheet.getRow(1).eachCell((cell, colNumber) => {
                const type = columnTypes[colNumber];
                if (type === 'spacer')     cell.style = spacerStyle;
                else if (type === 'unitNumber') cell.style = unitHeaderStyle;
                else if (type === 'rack')  cell.style = rackHeaderStyle;
            });

            const firstDataRow = 2;
            const lastDataRow  = data.length;

            // עיצוב שורות נתונים
            for (let row = 2; row <= data.length; row++) {
                for (let col = 1; col <= columnTypes.length; col++) {
                    const type = columnTypes[col];
                    const cell = worksheet.getCell(row, col);

                    if (type === 'unitNumber') {
                        cell.style = unitNumberStyle;
                    } else if (type === 'spacer') {
                        cell.style = spacerStyle;
                        cell.value = '';
                    } else if (type === 'rack') {
                        const isEmpty = !cell.value;

                        if (!isEmpty) {
                            cell.style = JSON.parse(
                                JSON.stringify(lightGrayStyle));

                            const uPosition  = maxU - (row - 2);
                            const currentRackId = colToRackId[col];
                            const cellData   = currentRackId
                                ? rackMatrix[currentRackId]?.[uPosition]
                                : null;
                            const isOneU = cellData && cellData.size === 1;

                            if (isOneU) {
                                cell.font = { size: 5 };
                            } else {
                                const textLength =
                                    cell.value?.toString().length || 0;
                                if (textLength > 30)
                                    cell.font = { size: 7 };
                                else if (textLength > 20)
                                    cell.font = { size: 8 };
                                else
                                    cell.font = { size: 9 };
                            }
                        } else {
                            cell.style = JSON.parse(
                                JSON.stringify(darkGrayStyle));
                        }

                        const thickSide = {
                            style: 'medium',
                            color: { argb: 'FF000000' }
                        };
                        const thinLine = {
                            style: 'thin',
                            color: { argb: 'FF000000' }
                        };
                        const noLine = { style: 'none' };

                        cell.border = {
                            left:   thickSide,
                            right:  thickSide,
                            top: row === firstDataRow ? thickSide
                                : (isEmpty ? noLine : thinLine),
                            bottom: row === lastDataRow ? thickSide
                                : (isEmpty ? noLine : thinLine)
                        };
                    }
                }
            }

            // ── מיזוג תאים ──
            colIndex = 1;
            groupPrefixes.forEach((prefix, groupIndex) => {
                const racksInGroup = rackGroups[prefix];

                racksInGroup.forEach(rackId => {
                    colIndex++; // דלג על עמודת U

                    const maxU = rackIds.reduce((max, rackId) => {
                        return Math.max(max, this.getRackUSize(rackId) || 42);
                    }, 42);

                    for (let u = maxU; u >= 1; u--) {
                        const rowIndex  = maxU - (u - 2);;
                        const cellData  = rackMatrix[rackId][u];

                        if (cellData && cellData.isStart && cellData.size > 1) {
                            worksheet.mergeCells(
                                rowIndex, colIndex,
                                rowIndex + cellData.size - 1, colIndex
                            );
                            const cell = worksheet.getCell(rowIndex, colIndex);
                            if (cell.style) {
                                cell.style.alignment = {
                                    vertical: 'middle',
                                    horizontal: 'center',
                                    wrapText: true
                                };
                            }
                        }
                    }
                    colIndex++;
                });

                if (groupIndex < groupPrefixes.length - 1) colIndex++;
            });

            // ── שמירה ──
            const siteName = this._getDCDisplayName(this.currentDataCenter);
            const fileName = `תיעוד ציודים - ${siteName}.xlsx`;

            const buffer = await workbook.xlsx.writeBuffer();
            saveAs(new Blob([buffer]), fileName);

            this.hideGlobalLoader();
            this._notify('קובץ אקסל נוצר בהצלחה', 'success');

        } catch (error) {
            console.error('Error generating Excel file:', error);
            this.hideGlobalLoader();
            this._notify('שגיאה ביצירת קובץ אקסל', 'error');
        }
    }

    /**
     * הכנת נתונים לפורמט אקסל המקורי
     * @returns {Array} - מערך דו-ממדי של נתונים
     */
    prepareExcelDataInOriginalFormat() {
        // מיון הארונות לפי מזהה
        const rackIds = Object.keys(this.racksData[this.currentDataCenter]).sort();

        // יצירת מערך דו-ממדי לנתונים
        const data = [];

        // שורת כותרות - שם הגיליון
        const headerRow1 = [this.currentDataCenter];
        for (let i = 1; i < rackIds.length * 2; i++) {
            headerRow1.push("");
        }
        data.push(headerRow1);

        // שורת כותרות - מזהי ארונות
        const headerRow2 = [""];
        rackIds.forEach((rackId, index) => {
            headerRow2.push(rackId);
            headerRow2.push("");
        });
        data.push(headerRow2);

        // יצירת מיפוי של הציוד לפי מיקום בכל ארון
        const rackEquipmentMap = {};
        rackIds.forEach(rackId => {
            rackEquipmentMap[rackId] = {};

            const rackData = this.racksData[this.currentDataCenter][rackId] || [];
            rackData.forEach(item => {
                const startPosition = item.startPosition || item.StartPosition || 0; // U תחתון
                const equipment = item.equipment || item.Equipment || '';
                const size = item.size_units || item.SizeUnits || 1;

                // שמירת הציוד במיקום המתאים (מתחתון לעליון)
                for (let i = 0; i < size; i++) {
                    const currentPosition = startPosition + i;  // מתחתון לעליון
                    if (currentPosition > 0 && currentPosition <= 42) {
                        rackEquipmentMap[rackId][currentPosition] = equipment;
                    }
                }
            });
        });

        // יצירת שורות לכל מיקום (U)
        const maxU = rackIds.reduce((max, rackId) => {
            return Math.max(max, this.getRackUSize(rackId) || 42);
        }, 42);

        for (let u = maxU; u >= 1; u--) {
            const row = [u];

            rackIds.forEach(rackId => {
                // הוספת הציוד במיקום הנוכחי
                row.push(rackEquipmentMap[rackId][u] || "");
                // הוספת עמודת רווח ריקה
                row.push("");
            });

            data.push(row);
        }

        return data;
    }

    /**
     * יצירת קובץ אקסל מנתוני הארונות
     */
    generateExcelFile() {
        try {
            // הכנת הנתונים לפורמט אקסל
            const workbook = XLSX.utils.book_new();

            // יצירת גיליון נתונים
            const sheetName = this._getDCDisplayName(this.currentDataCenter);

            // הכנת מערך הנתונים
            const data = this.prepareExcelData();

            // יצירת גיליון עבודה
            const worksheet = XLSX.utils.aoa_to_sheet(data);

            // הוספת הגיליון לחוברת העבודה
            XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

            // הגדרת רוחב עמודות
            const columnWidths = [
                { wch: 10 }, // מספר יחידה
                { wch: 40 }, // שם ציוד
                { wch: 15 }, // סוג ציוד
                { wch: 10 }, // גודל
                { wch: 15 }  // מזהה ארון
            ];
            worksheet['!cols'] = columnWidths;

            // שמירת הקובץ
            const fileName = `DataCenter_${this.currentDataCenter}_${new Date().toISOString().split('T')[0]}.xlsx`;
            XLSX.writeFile(workbook, fileName);

            this.hideGlobalLoader();
            this._notify('קובץ אקסל נוצר בהצלחה', 'success');
        } catch (error) {
            this.hideGlobalLoader();
            console.error('Error generating Excel file:', error);
            this._notify('שגיאה ביצירת קובץ אקסל', 'error');
        }
    }

    /**
     * הכנת נתונים לפורמט אקסל
     * @returns {Array} - מערך דו-ממדי של נתונים
     */
    prepareExcelData() {
        // יצירת כותרות
        const headers = ['מספר יחידה', 'שם ציוד', 'סוג ציוד', 'גודל (U)', 'מזהה ארון'];
        const data = [headers];

        // מיון הארונות לפי מזהה
        const rackIds = Object.keys(this.racksData[this.currentDataCenter]).sort();

        // עבור על כל הארונות
        rackIds.forEach(rackId => {
            const rackData = this.racksData[this.currentDataCenter][rackId] || [];

            // מיון הציוד לפי מיקום (מלמעלה למטה)
            const sortedEquipment = [...rackData].sort((a, b) => {
                const posA = a.startPosition || a.StartPosition || 0;
                const posB = b.startPosition || b.StartPosition || 0;
                return posB - posA; // מיון יורד
            });

            // הוספת שורות לכל פריט ציוד
            sortedEquipment.forEach(item => {
                const position = item.startPosition || item.StartPosition || 0;
                const equipment = item.equipment || item.Equipment || '';
                const type = this.getEquipmentTypeName(item.type || item.Type || 'other');
                const size = item.size_units || item.SizeUnits || 1;

                data.push([position, equipment, type, size, rackId]);
            });
        });

        return data;
    }

    /**
     * טעינת ספריית html2canvas אם לא נטענה
     * @returns {Promise<void>}
     */
    async loadHtml2CanvasIfNeeded() {
        if (typeof html2canvas !== 'undefined') {
            return Promise.resolve(); // הספרייה כבר נטענה
        }

        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://html2canvas.hertzen.com/dist/html2canvas.min.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Failed to load html2canvas'));
            document.head.appendChild(script);
        });
    }

    /**
    * הדפסת כל הארונות בחדר השרתים הנוכחי
    */
    async printAllRacks() {
        const container = document.getElementById('allRacksContainer');
        if (!container) return;
        // שליפת כל הדיבים של הארונות הבודדים בתוך הגריד
        const rackElements = Array.from(container.querySelectorAll('.rack-container'));
        if (rackElements.length === 0) return;
        this.showGlobalLoader(`מכין דפי הדפסה (0/${Math.ceil(rackElements.length / 7)})...`);

        try {
            const pageImages = [];

            // מעבר על הארונות בקבוצות של 7
            for (let i = 0; i < rackElements.length; i += 7) {
                const chunkIndex = Math.floor(i / 7) + 1;
                this.showGlobalLoader(`מכין דף ${chunkIndex}...`);

                // יצירת קונטיינר זמני בלתי נראה לצילום הקבוצה הנוכחית
                const tempWrapper = document.createElement('div');
                tempWrapper.style.display = 'grid';
                tempWrapper.style.gridTemplateColumns = 'repeat(7, 1fr)';
                tempWrapper.style.gap = '10px';
                tempWrapper.style.width = '1600px'; // רוחב נדיב לצילום איכותי
                tempWrapper.style.height = '1100px'; // כופה גובה של דף לרוחב
                tempWrapper.style.position = 'absolute';
                tempWrapper.style.left = '-9999px';
                tempWrapper.style.backgroundColor = 'white';
                document.body.appendChild(tempWrapper);
                const currentRacks = rackElements.slice(i, i + 7);
                currentRacks.forEach(rack => {
                    const clone = rack.cloneNode(true);
                    // פקודת הקסם: ביטול הגבלות גובה ומתיחה למקסימום
                    clone.style.height = '100% !important';
                    clone.style.minHeight = '1000px';
                    clone.style.display = 'flex';
                    clone.style.flexDirection = 'column';

                    // מוודא שהחלק הפנימי של הארון (היחידות) נמתח גם הוא
                    const rackUnits = clone.querySelector('.rack-units');
                    if (rackUnits) rackUnits.style.flexGrow = '1';

                    tempWrapper.appendChild(clone);
                });
                // צילום הקבוצה
                const canvas = await html2canvas(tempWrapper, {
                    scale: 1.5,
                    useCORS: true,
                    backgroundColor: '#ffffff'
                });

                pageImages.push(canvas.toDataURL('image/jpeg', 0.9));
                document.body.removeChild(tempWrapper);
            }
            // יצירת תוכן ההדפסה עם תמונה לכל דף
            const printContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <style>
                @page { size: A4 landscape; margin: 0.5cm; }
                body { margin: 0; padding: 0; background: white; }
                .print-page {
                    width: 100%;
                    height: 100vh;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    page-break-after: always;
                }
                img {
                    max-width: 100%;
                    max-height: 100%;
                    object-fit: contain;
                }
            </style>
        </head>
        <body>
            ${pageImages.map(img => `<div class="print-page"><img src="${img}"></div>`).join('')}
            <script>
                window.onload = () => {
                    window.print();
                    setTimeout(() => window.close(), 500);
                };
            </script>
        </body>
        </html>`;
            const printWindow = window.open('', '_blank');
            printWindow.document.write(printContent);
            printWindow.document.close();
        } catch (error) {
            console.error('Print error:', error);
            this._notify('שגיאה בתהליך ההדפסה', 'error');
        } finally {
            this.hideGlobalLoader();
        }
    }



    /**
     * קבלת סגנונות CSS להדפסה
     */
    getPrintStyles() {
        return `
        .equipment-item {
            position: relative;
            border: 1px solid #ccc;
            margin-bottom: 2px;
            padding: 5px;
            background-color: #f9f9f9;
            border-radius: 3px;
            overflow: hidden;
        }
        .equipment-info {
            display: flex;
            flex-direction: column;
            justify-content: center;
            height: 100%;
        }
        .model-name {
            text-align: center;
            font-weight: bold;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .type-server {
            background-color: #d4edda;
            border-color: #c3e6cb;
        }
        .type-switch {
            background-color: #cce5ff;
            border-color: #b8daff;
        }
        .type-storage {
            background-color: #fff3cd;
            border-color: #ffeeba;
        }
        .pos-1 { height: 20px; }
        .pos-2 { height: 20px; }
        .pos-3 { height: 20px; }
        .pos-4 { height: 20px; }
        .pos-5 { height: 20px; }
        .size-1 { height: 20px; }
        .size-2 { height: 40px; }
        .size-3 { height: 60px; }
        .size-4 { height: 80px; }
        .size-5 { height: 100px; }
        .size-6 { height: 120px; }
        .size-7 { height: 140px; }
        .size-8 { height: 160px; }
        .size-9 { height: 180px; }
        .size-10 { height: 200px; }
    `;
    }

    /**
     * סגירת מודל כל הארונות
     */
    closeAllRacksModal() {
        document.getElementById('allRacksModal').style.display = 'none';
        document.getElementById('allRacksModal').remove();
    }

    /**
    * יצירת HTML לסיכום הציוד בארון
    * @param {Array} rackData - נתוני הארון
    * @returns {string} - קוד HTML
    */
    generateRackSummaryHTML(rackData) {
        // ספירת סוגי ציוד
        const typeCounts = {
            server: 0,
            switch: 0,
            storage: 0,
            other: 0
        };

        rackData.forEach(item => {
            const type = item.type || 'other';
            if (typeCounts.hasOwnProperty(type)) {
                typeCounts[type]++;
            } else {
                typeCounts.other++;
            }
        });

        return `
        <li><i class="fas fa-server"></i> שרתים: ${typeCounts.server}</li>
        <li><i class="fas fa-network-wired"></i> מתגים: ${typeCounts.switch}</li>
        <li><i class="fas fa-database"></i> אחסון: ${typeCounts.storage}</li>
        <li><i class="fas fa-cube"></i> אחר: ${typeCounts.other}</li>
        <li><i class="fas fa-hdd"></i> סה"כ פריטים: ${rackData.length}</li>
    `;
    }

    /**
    * קבלת שם סוג הציוד בעברית
    * @param {string} type - סוג הציוד
    * @returns {string} - שם בעברית
    */
    getEquipmentTypeName(type) {
        switch (type) {
            case 'server': return 'שרת';
            case 'switch': return 'מתג';
            case 'storage': return 'אחסון';
            default: return 'אחר';
        }
    }

    /**
    * ייצוא נתוני ארון להדפסה באמצעות צילום מסך
    */
    exportRackData() {
        if (!this.currentRack) {
            alert('אין נתונים לייצוא');
            return;
        }

        try {
            // מצא את אלמנט הפופאפ של הארון
            const rackContainer = document.querySelector('.rack-container');
            if (!rackContainer) {
                throw new Error('לא נמצא אלמנט הארון');
            }

            // שימוש בספריית html2canvas לצילום מסך של הארון
            // נטען את הספרייה דינמית אם היא לא קיימת
            if (typeof html2canvas === 'undefined') {
                // הודעה למשתמש
                this._notify('טוען ספריית צילום מסך...', 'info');

                // טעינת הספרייה
                const script = document.createElement('script');
                script.src = 'https://html2canvas.hertzen.com/dist/html2canvas.min.js';
                script.onload = () => {
                    // לאחר טעינת הספרייה, המשך בתהליך
                    this.captureAndPrintRack(rackContainer);
                };
                script.onerror = () => {
                    this._notify('שגיאה בטעינת ספריית צילום מסך', 'error');
                };
                document.head.appendChild(script);
            } else {
                // אם הספרייה כבר טעונה, המשך ישירות
                this.captureAndPrintRack(rackContainer);
            }
        } catch (error) {
            console.error('Error exporting rack data:', error);
            this._notify('שגיאה בייצוא נתוני הארון', 'error');
        }
    }

    /**
    * הוספת ציוד חדש לארון
    * @param {string} rackId - מזהה הארון
    * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
    * @param {number} startPosition - מיקום התחלתי (U)
    * @param {number} sizeUnits - גודל הציוד ביחידות U
    * @param {string} equipment - שם הציוד
    */
    async addEquipment(rackId, dataCenterType, startPosition, sizeUnits, equipment) {
        try {
            // בדיקה מקדימה אם ה-U תפוס
            const checkResponse = await fetch(`/DataCenter/CheckUPositionsAvailability?rackId=${rackId}&dataCenterType=${dataCenterType}&startPosition=${startPosition}&sizeUnits=${sizeUnits}`);
            const checkData = await checkResponse.json();

            if (!checkData.isAvailable) {
                const topPos = startPosition + sizeUnits - 1;
                const reason = checkData.reason || '';
                const msg = checkData.error
                    || (reason === 'overflow'
                        ? `הציוד חורג מגודל הארון: מיקום U${startPosition}–U${topPos} בארון ${this.getRackName(rackId)}`
                        : `שגיאה: מיקום U${startPosition}–U${topPos} בארון ${this.getRackName(rackId)} כבר תפוס`);
                this._notify(msg, 'error');
                return { success: false, error: msg };
            }

            const response = await fetch('/DataCenter/AddEquipment', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    rackId,
                    dataCenterType,
                    startPosition,
                    sizeUnits,
                    equipment
                })
            });

            const data = await response.json();

            if (data.success) {
                this._notify('הציוד נוסף בהצלחה', 'success');

                // עדכון נתוני הארון בזיכרון המקומי
                if (!this.racksData[dataCenterType]) {
                    this.racksData[dataCenterType] = {};
                }
                if (!this.racksData[dataCenterType][rackId]) {
                    this.racksData[dataCenterType][rackId] = [];
                }

                // הוספת הציוד החדש לנתונים המקומיים
                this.racksData[dataCenterType][rackId].push({
                    startPosition: startPosition,
                    size_units: sizeUnits,
                    equipment: equipment,
                    type: data.equipment?.type || 'other'
                });

                // רענון תצוגת הארון
                await this.showRackDetails(rackId);
            } else {
                this._notify(`שגיאה בהוספת ציוד: ${data.error}`, 'error');
            }

            return data;
        } catch (error) {
            console.error('Error adding equipment:', error);
            this._notify('שגיאה בהוספת ציוד', 'error');
            throw error;
        }
    }

    /**
     * עריכת ציוד קיים בארון
     * @param {Object} params - פרמטרים לעריכה
     */
    async editEquipment(params) {
        try {
            const response = await fetch('/DataCenter/EditEquipment', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rackId:                params.rackId,
                    dataCenterType:        params.dataCenterType,
                    originalStartPosition: params.originalStartPosition,
                    originalEquipment:     params.originalEquipment,
                    newRackId:             params.newRackId || params.rackId,
                    // הוסף תמיכה בשינוי אתר
                    newDataCenterType:     params.newDataCenterType 
                                        || params.dataCenterType,
                    newStartPosition:      params.newStartPosition,
                    newSizeUnits:          params.newSizeUnits,
                    newEquipment:          params.newEquipment
                })
            });

            const data = await response.json();

            if (data.success) {
                this._notify(data.message || 'הציוד עודכן בהצלחה', 'success');

                const targetDC     = data.newDataCenterType 
                                    || params.newDataCenterType 
                                    || params.dataCenterType;
                const targetRackId = params.newRackId || params.rackId;

                const isMoving = !!(
                    (params.newRackId && 
                    params.newRackId !== params.rackId) ||
                    (params.newDataCenterType &&
                    params.newDataCenterType !== params.dataCenterType)
                );

                if (this.racksData[params.dataCenterType]) {
                    // הסרה מהמקור
                    const sourceArr = 
                        this.racksData[params.dataCenterType][params.rackId];
                    if (sourceArr) {
                        const idx = sourceArr.findIndex(item => {
                            const pos = item.startPosition 
                                        || item.StartPosition || 0;
                            const nm  = item.equipment 
                                        || item.Equipment || '';
                            return pos === params.originalStartPosition &&
                                nm.toLowerCase() === 
                                params.originalEquipment.toLowerCase();
                        });
                        if (idx !== -1) sourceArr.splice(idx, 1);
                    }
                }

                // הוספה ליעד
                if (!this.racksData[targetDC])
                    this.racksData[targetDC] = {};
                if (!this.racksData[targetDC][targetRackId])
                    this.racksData[targetDC][targetRackId] = [];

                this.racksData[targetDC][targetRackId].push({
                    startPosition: params.newStartPosition,
                    size_units:    params.newSizeUnits,
                    equipment:     params.newEquipment,
                    type: this.determineEquipmentType(params.newEquipment)
                });

                const preview = document.getElementById('rackPreviewPopup');
                if (preview) preview.remove();

                // רענון תצוגה
                if (isMoving) {
                    await this.showRackDetails(targetRackId);
                } else {
                    await this.showRackDetails(params.rackId);
                }

            } else {
                this._notify(
                    `שגיאה בעדכון ציוד: ${data.error}`, 'error');
            }

            return data;
        } catch (error) {
            console.error('Error editing equipment:', error);
            this._notify('שגיאה בעדכון ציוד', 'error');
            throw error;
        }
    }

    // פונקציה עזר לקביעת סוג הציוד
    determineEquipmentType(equipment) {
        if (!equipment) return "other";

        equipment = equipment.toLowerCase();

        if (equipment.includes("server") || equipment.includes("שרת") ||
            equipment.includes("cl-") || equipment.includes("power") ||
            equipment.includes("dell") || equipment.includes("hp ") ||
            equipment.includes("ucs") || equipment.includes("apollo")) {
            return "server";
        }
        else if (equipment.includes("switch") || equipment.includes("מתג") ||
            equipment.includes("cisco") || equipment.includes("sw") ||
            equipment.includes("arista") || equipment.includes("nexus") ||
            equipment.includes("network") || equipment.includes("ilo sw")) {
            return "switch";
        }
        else if (equipment.includes("storage") || equipment.includes("אחסון") ||
            equipment.includes("ds") || equipment.includes("emc") ||
            equipment.includes("infinibox") || equipment.includes("isilon") ||
            equipment.includes("san") || equipment.includes("tape")) {
            return "storage";
        }
        else {
            return "other";
        }
    }

    /**
     * הסרת ציוד מארון
     * @param {string} rackId - מזהה הארון
     * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
     * @param {number} startPosition - מיקום התחלתי (U)
     * @param {string} equipment - שם הציוד
     */
    async removeEquipment(rackId, dataCenterType, startPosition, equipment) {
        try {
            const response = await fetch('/DataCenter/RemoveEquipment', {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    rackId,
                    dataCenterType,
                    startPosition,
                    equipment
                })
            });

            const data = await response.json();

            if (data.success) {
                this._notify('הציוד הוסר בהצלחה', 'success');

                // עדכון נתוני הארון בזיכרון המקומי
                if (this.racksData[dataCenterType] && this.racksData[dataCenterType][rackId]) {
                    const rackData = this.racksData[dataCenterType][rackId];

                    // מחיקת הציוד
                    const indexToRemove = rackData.findIndex(item => {
                        const itemPosition = item.startPosition || item.StartPosition;
                        const itemEquipment = item.equipment || item.Equipment;

                        return itemPosition === startPosition &&
                            itemEquipment === equipment;
                    });

                    if (indexToRemove !== -1) {
                        rackData.splice(indexToRemove, 1);
                    }

                    if (this.currentRack && this.currentRack.id === rackId) {
                        this.currentRack.data = rackData;
                    }
                }

                // רענון תצוגת הארון
                await this.showRackDetails(rackId);
            } else {
                this._notify(`שגיאה בהסרת ציוד: ${data.error}`, 'error');
            }

            return data;
        } catch (error) {
            console.error('Error removing equipment:', error);
            this._notify('שגיאה בהסרת ציוד', 'error');
            throw error;
        }
    }

    /**
     * הצגת מודל להוספת/עריכת ציוד
     * @param {string} mode - 'add' או 'edit'
     * @param {Object} equipmentData - נתוני הציוד לעריכה (אופציונלי)
     */
    showEquipmentEditModal(mode, equipmentData = null) {
        this.createEquipmentEditModal();

        const modal = document.getElementById('equipmentEditModal');
        const title = document.getElementById('equipmentEditTitle');
        const form = document.getElementById('equipmentEditForm');

        form.reset();

        const uLimit = this.getRackUSize(this.currentRack?.id);
        const startLimit = document.getElementById('equipmentStartPosition');
        const sizeLimit = document.getElementById('equipmentSizeUnits');
        if (startLimit) startLimit.max = String(uLimit);
        if (sizeLimit) sizeLimit.max = String(uLimit);

        // ניקוי שדות נסתרים
        document.getElementById('originalStartPosition').value = '';
        document.getElementById('originalEquipment').value = '';
        document.getElementById('equipmentRackId').value =
            this.currentRack?.id || '';
        document.getElementById('equipmentDataCenterTypeInternal').value =
            this.currentDataCenter || '';

        if (mode === 'add') {
            title.textContent = 'הוספת ציוד חדש';
            document.getElementById('equipmentEditSubmitBtn').textContent =
                'הוסף ציוד';

            document.getElementById('equipmentDataCenterType').value =
                this.getDataCenterDisplayName(
                    this.currentDataCenter, this.currentRack?.id);
            document.getElementById('equipmentDataCenterType').readOnly = true;
            document.getElementById('equipmentStartPosition').value = '';
            document.getElementById('equipmentSizeUnits').value = '1';
            document.getElementById('equipmentName').value = '';

        } else if (mode === 'edit' && equipmentData) {
            title.textContent = 'עריכת ציוד';
            document.getElementById('equipmentEditSubmitBtn').textContent =
                'שמור שינויים';

            document.getElementById('equipmentDataCenterType').value =
                this.getDataCenterDisplayName(
                    this.currentDataCenter, this.currentRack?.id);
            document.getElementById('equipmentDataCenterType').readOnly = true;

            document.getElementById('equipmentStartPosition').value =
                equipmentData.startPosition;
            document.getElementById('equipmentSizeUnits').value =
                equipmentData.size_units;
            document.getElementById('equipmentName').value =
                equipmentData.equipment;

            document.getElementById('originalStartPosition').value =
                equipmentData.startPosition;
            document.getElementById('originalEquipment').value =
                equipmentData.equipment;

            // *** הוסר: populateRackSelector() ***
        }

        modal.style.display = 'flex';
    }

    /**
 * קבלת שם תצוגה של חדר השרתים לפי סוג וארון
 * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
 * @param {string} rackId - מזהה הארון (אופציונלי)
 * @returns {string} - שם תצוגה
 */
    getDataCenterDisplayName(dataCenterType, rackId = '') {
        if (dataCenterType === 'PT') {
            return 'פתח תקווה';
        }

        if (dataCenterType === 'RG') {
            // זיהוי החדר לפי מזהה הארון
            // ארונות שמתחילים ב-A שייכים לחדר A - STORAGE
            // ארונות שמתחילים ב-B שייכים לחדר ראשי - B
            if (rackId) {
                const prefix = rackId.charAt(0).toUpperCase();
                if (prefix === 'A') {
                    return 'RG - חדר A - STORAGE';
                } else if (prefix === 'B') {
                    return 'RG - חדר ראשי - B';
                }
            }
            // ברירת מחדל אם אין מזהה ארון
            return 'רמת גן';
        }

        return this._getDCDisplayName(dataCenterType);
    }

    populateRackSelector() {
        const select = document.getElementById('newRackIdSelect');
        if (!select) return;

        const currentRackId = this.currentRack?.id || '';
        const currentDC     = this.currentDataCenter || '';

        select.innerHTML = '';

        // בנה optgroup לכל אתר
        ['PT', 'RG'].forEach(dc => {
            const dcName  = this.getDataCenterDisplayName(dc);
            const racks   = this.racksData[dc] || {};
            const rackIds = Object.keys(racks).sort();

            if (rackIds.length === 0) return;

            const group = document.createElement('optgroup');
            group.label = `${dcName} (${dc})`;

            // ברירת מחדל - אותו ארון (ראשון ברשימה)
            rackIds.forEach(rackId => {
                const option = document.createElement('option');
                // ערך מכיל גם DC וגם rackId
                option.value = `${dc}:${rackId}`;
                option.textContent = rackId;

                // סמן את הארון הנוכחי
                if (rackId === currentRackId && dc === currentDC) {
                    option.textContent += ' (נוכחי)';
                    option.selected = true;
                }

                group.appendChild(option);
            });

            select.appendChild(group);
        });

        // מאזין לשינוי - חלץ DC ו-rackId
        select.removeEventListener('change', select._previewHandler);
        select._previewHandler = (e) => {
            const val = e.target.value;
            if (!val) return;

            const [dc, rackId] = val.split(':');

            if (rackId && rackId !== currentRackId) {
                this.showRackPreviewPopup(rackId);
            } else {
                const popup = document.getElementById('rackPreviewPopup');
                if (popup) popup.remove();
            }

            // שמור DC ו-rackId נפרד לשדות נסתרים
            const newRackHidden = document.getElementById('equipmentRackId');
            // עדכן שדה נסתר של DC חדש
            let newDCHidden = document.getElementById('newEquipmentDataCenterType');
            if (!newDCHidden) {
                newDCHidden = document.createElement('input');
                newDCHidden.type = 'hidden';
                newDCHidden.id   = 'newEquipmentDataCenterType';
                document.getElementById('equipmentEditForm')
                    ?.appendChild(newDCHidden);
            }
            newDCHidden.value = dc || currentDC;

            this.checkPositionAvailability();
        };
        select.addEventListener('change', select._previewHandler);
    }

    /**
     * יצירת מודל להוספת/עריכת ציוד
     */
    createEquipmentEditModal() {
        if (document.getElementById('equipmentEditModal')) return;

        const modalHTML = `
        <div id="equipmentEditModal" class="modal-overlay">
            <div class="modal-content equipment-edit-modal">
                <div class="modal-header">
                    <h3 id="equipmentEditTitle">הוספת/עריכת ציוד</h3>
                    <button class="modal-close" 
                        onclick="dataCenterManager.closeEquipmentEditModal()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <form id="equipmentEditForm">
                        <div class="form-group">
                            <label for="equipmentName">שם הציוד</label>
                            <input type="text" id="equipmentName"
                                class="form-input" required>
                        </div>
                        <div class="form-group">
                            <label for="equipmentDataCenterType">חדר/אתר</label>
                            <input type="text" id="equipmentDataCenterType" 
                                class="form-input" readonly>
                        </div>
                        <div class="form-group">
                            <label for="equipmentStartPosition">
                                מיקום התחלתי (U)
                                <span class="tooltip-wrapper">
                                    <i class="fas fa-info-circle tooltip-icon"></i>
                                    <span class="tooltip-text">
                                        מיקום הציוד נספר <strong>מלמטה למעלה</strong>
                                    </span>
                                </span>
                            </label>
                            <input type="number" id="equipmentStartPosition"
                                class="form-input" min="1" max="42" required>
                            <div id="positionErrorMessage"
                                class="position-error-message"></div>
                        </div>
                        <div class="form-group">
                            <label for="equipmentSizeUnits">גודל (יחידות U)</label>
                            <input type="number" id="equipmentSizeUnits" 
                                class="form-input" min="1" max="42" 
                                value="1" required>
                        </div>
                        <!-- *** הוסר: newRackIdGroup *** -->

                        <!-- שדות נסתרים -->
                        <input type="hidden" id="originalStartPosition">
                        <input type="hidden" id="originalEquipment">
                        <input type="hidden" id="equipmentRackId">
                        <input type="hidden" id="equipmentDataCenterTypeInternal">
                    </form>
                </div>
                <div class="modal-footer">
                    <button id="equipmentEditSubmitBtn" class="btn-primary" 
                        onclick="dataCenterManager.submitEquipmentEdit()">
                        הוסף ציוד
                    </button>
                    <button class="btn-secondary" 
                        onclick="dataCenterManager.closeEquipmentEditModal()">
                        ביטול
                    </button>
                </div>
            </div>
        </div>`;

        document.body.insertAdjacentHTML('beforeend', modalHTML);

        // מאזיני אירועים לבדיקת זמינות מיקום
        const startPositionInput = document.getElementById('equipmentStartPosition');
        const sizeUnitsInput = document.getElementById('equipmentSizeUnits');

        if (startPositionInput) {
            startPositionInput.addEventListener('change',
                () => this.checkPositionAvailability());
            startPositionInput.addEventListener('input',
                () => this.checkPositionAvailability());
        }
        if (sizeUnitsInput) {
            sizeUnitsInput.addEventListener('change',
                () => this.checkPositionAvailability());
            sizeUnitsInput.addEventListener('input',
                () => this.checkPositionAvailability());
        }
    }

    /**
 * הצגת תצוגה מקדימה של ארון יעד בפופאפ קטן
 * @param {string} rackId - מזהה הארון
 */
    showRackPreviewPopup(rackId) {
        // הסרת פופאפ קודם אם קיים
        const existingPopup = document.getElementById('rackPreviewPopup');
        if (existingPopup) existingPopup.remove();

        if (!rackId || !this.currentDataCenter) return;

        const rackData = this.racksData[this.currentDataCenter]?.[rackId] || [];

        // ***  קריאה נכונה של שמות השדות (PascalCase מהשרת) ***
        const uLimit = this.getRackUSize(rackId);
        const uMap = {};
        for (let u = 1; u <= uLimit; u++) uMap[u] = null;

        rackData.forEach(item => {
            // *** תיקון: תמיכה בשני פורמטים של שמות שדות ***
            const start = item.StartPosition || item.startPosition || 0;
            const size = item.SizeUnits || item.size_units || 1;
            const name = item.Equipment || item.equipment || '';
            const type = item.Type || item.type || 'other';

            if (start <= 0 || size <= 0) return;

            for (let u = start + size - 1; u >= start && u >= 1; u--) {
                uMap[u] = {
                    name,
                    type,
                    size,
                    // *** תיקון: isTop = U העליון של הציוד (start + size - 1) ***
                    isTop: u === (start + size - 1)
                };
            }
        });

        // גובה שורה בסיסי לכל U
        const ROW_H = 18;
        // בניית שורות הארון מגודל הארון (42U / 48U / 52U) עד U1
        // כל ציוד מקבל בלוק אחד בגובה size*ROW_H
        // כל U פנוי מקבל שורה בגובה ROW_H
        let rackRowsHTML = '';
        let u = uLimit;

        while (u >= 1) {
            const cell = uMap[u];

            if (cell && cell.isTop) {
                // ─── ראש הציוד: בלוק אחד בגובה כל היחידות ───
                const blockH = cell.size * ROW_H;
                // *** חישוב נכון של U תחתון ***
                const uBottom = u - cell.size + 1;

                // ─── תיקון תווית U ───
                // 1U  → מציג רק "U1" בצד שמאל (ללא חץ)
                // 2U  → מציג טווח "U_top / U_bottom" ללא חץ ↕
                // 3U+ → מציג טווח עם חץ ↕ באמצע

                let uLabelHTML;
                if (cell.size === 1) {
                    uLabelHTML = `
                    <div style="
                        font-size:9px;
                        color:#004085;
                        font-weight:bold;
                        min-width:22px;
                        text-align:center;
                        flex-shrink:0;">
                        U${u}
                    </div>`;
                } else if (cell.size === 2) {
                    // ─── 2U: טווח ללא חץ ↕ ───
                    uLabelHTML = `
                    <div style="
                        display:flex;
                        flex-direction:column;
                        align-items:center;
                        justify-content:space-between;
                        font-size:9px;
                        color:#004085;
                        font-weight:bold;
                        min-width:22px;
                        height:100%;
                        flex-shrink:0;
                        padding: 2px 0;">
                        <span>U${u}</span>
                        <span>U${uBottom}</span>
                    </div>`;
                } else {
                    // ─── 3U+: טווח עם חץ ↕ באמצע ───
                    uLabelHTML = `
                    <div style="
                        display:flex;
                        flex-direction:column;
                        align-items:center;
                        justify-content:space-between;
                        font-size:9px;
                        color:#004085;
                        font-weight:bold;
                        min-width:22px;
                        height:100%;
                        flex-shrink:0;
                        padding: 2px 0;">
                        <span>U${u}</span>
                        <span style="font-size:8px;color:#6699cc;">↕</span>
                        <span>U${uBottom}</span>
                    </div>`;
                }

                rackRowsHTML += `
                <div style="
                    display: flex;
                    flex-direction: row;
                    align-items: stretch;
                    height: ${blockH}px;
                    min-height: ${blockH}px;
                    max-height: ${blockH}px;
                    background: #cce5ff;
                    border-right: 3px solid #004085;
                    border-bottom: 2px solid #004085;
                    box-sizing: border-box;
                    overflow: hidden;
                    padding: 2px 4px;
                    gap: 4px;
                " title="${cell.name} | U${uBottom}–U${u} | ${cell.size}U">

                    <!-- תווית U -->
                    ${uLabelHTML}

                    <!-- שם ציוד -->
                    <div style="
                        flex: 1;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: ${cell.size === 1 ? '9px' : '10px'};
                        font-weight: bold;
                        color: #004085;
                        overflow: hidden;
                        text-overflow: ellipsis;
                        white-space: ${cell.size === 1 ? 'nowrap' : 'normal'};
                        word-break: break-word;
                        text-align: center;
                        line-height: 1.2;">
                        ${cell.name}
                    </div>

                    <!-- badge גודל -->
                    <div style="
                        font-size: 8px;
                        background: #004085;
                        color: white;
                        border-radius: 3px;
                        padding: 1px 4px;
                        flex-shrink: 0;
                        align-self: flex-start;">
                        ${cell.size}U
                    </div>
                </div>`;

                // *** תיקון: קפיצה נכונה - מ-U עליון לאחר הציוד ***
                u -= cell.size;

            } else if (cell && !cell.isTop) {
                // *** שורת ביניים של ציוד - דלג ***
                u--;

            } else {
                // U פנוי
                rackRowsHTML += `
                <div style="
                    display: flex;
                    flex-direction: row;
                    align-items: center;
                    height: ${ROW_H}px;
                    min-height: ${ROW_H}px;
                    max-height: ${ROW_H}px;
                    background: #f8f9fa;
                    border-bottom: 1px solid #dee2e6;
                    box-sizing: border-box;
                    padding: 0 4px;
                    gap: 4px;
                " title="U${u} - פנוי">
                    <!-- מספר U -->
                    <div style="
                        min-width: 22px;
                        text-align: center;
                        font-size: 9px;
                        color: #aaa;
                        flex-shrink: 0;">
                        U${u}
                    </div>
                    <!-- קו ריק -->
                    <div style="
                        flex: 1;
                        height: 1px;
                        background: #dee2e6;">
                    </div>
                </div>`;
                u--;
            }
        }

        // ─── HTML של הפופאפ ───
        const popupHTML = `
        <div id="rackPreviewPopup" style="
            position: fixed;
            z-index: 99999;
            background: white;
            border: 2px solid #004085;
            border-radius: 8px;
            box-shadow: 0 8px 24px rgba(0,0,0,0.25);
            width: 280px;
            max-height: 85vh;
            display: flex;
            flex-direction: column;
            overflow: hidden;
            font-family: Arial, sans-serif;
        ">
            <!-- כותרת -->
            <div style="
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 8px 12px;
                background: #004085;
                color: white;
                flex-shrink: 0;
            ">
                <div style="font-weight:bold; font-size:14px;">
                    <i class="fas fa-server"></i>
                    ארון ${rackId}
                </div>
                <button onclick="document.getElementById('rackPreviewPopup').remove()"
                    style="
                        background: none;
                        border: none;
                        color: white;
                        cursor: pointer;
                        font-size: 16px;
                        padding: 0;
                        line-height: 1;
                    ">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <!-- גוף הארון - גלילה -->
            <div style="
                overflow-y: auto;
                flex: 1;
                padding: 4px;
            ">
                <div style="
                    border: 2px solid #333;
                    border-radius: 4px;
                    overflow: hidden;
                ">
                    <!-- כותרת ארון -->
                    <div style="
                        background: #333;
                        color: white;
                        text-align: center;
                        font-size: 11px;
                        font-weight: bold;
                        padding: 3px;
                    ">
                        ${rackId}
                    </div>

                    <!-- יחידות הארון -->
                    <div>
                        ${rackRowsHTML}
                    </div>
                </div>
            </div>

            <!-- כפתור פתיחה מלאה -->
            <div style="
                padding: 8px;
                border-top: 1px solid #dee2e6;
                flex-shrink: 0;
                text-align: center;
            ">
                <button onclick="
                    document.getElementById('rackPreviewPopup').remove();
                    dataCenterManager.showRackDetails('${rackId}');"
                    style="
                        background: #004085;
                        color: white;
                        border: none;
                        border-radius: 4px;
                        padding: 6px 14px;
                        cursor: pointer;
                        font-size: 12px;
                        width: 100%;
                    ">
                    <i class="fas fa-external-link-alt"></i>
                    פתח ארון מלא
                </button>
            </div>
        </div>`;

        document.body.insertAdjacentHTML('beforeend', popupHTML);
        this.positionPreviewNextToCurrentRack();
    }

    /**
     * מיקום הפופאפ משמאל לארון הנוכחי במודל
     */
    positionPreviewNextToCurrentRack() {
        const popup = document.getElementById('rackPreviewPopup');
        if (!popup) return;

        // חיפוש מיכל הארון הנוכחי
        const rackContainer = document.getElementById('rackContainer');
        if (!rackContainer) {
            // fallback - מרכז המסך
            popup.style.top = '50%';
            popup.style.left = '10px';
            popup.style.transform = 'translateY(-50%)';
            return;
        }

        const rect = rackContainer.getBoundingClientRect();
        const popupW = 260;
        const margin = 12;
        const vpH = window.innerHeight;
        const vpW = window.innerWidth;

        // מיקום אנכי - מיושר לראש הארון
        let top = rect.top;
        const maxH = vpH - margin * 2;
        if (top + maxH > vpH - margin) {
            top = vpH - maxH - margin;
        }
        if (top < margin) top = margin;

        // מיקום אופקי - משמאל לארון
        let left = rect.left - popupW - margin;
        if (left < margin) {
            // אם אין מקום משמאל - הצג מימין
            left = rect.right + margin;
        }
        if (left + popupW > vpW - margin) {
            left = vpW - popupW - margin;
        }

        popup.style.top = `${top}px`;
        popup.style.left = `${left}px`;
        popup.style.maxHeight = `${maxH}px`;
        popup.style.transform = 'none';
    }

    /**
     * מיקום הפופאפ ליד אלמנט מסוים
     * @param {HTMLElement} popup - אלמנט הפופאפ
     * @param {HTMLElement} anchor - אלמנט העוגן
     */
    positionPopupNearElement(popup, anchor) {
        if (!anchor) {
            // מרכז המסך כברירת מחדל
            popup.style.top = '50%';
            popup.style.left = '50%';
            popup.style.transform = 'translate(-50%, -50%)';
            return;
        }

        const rect = anchor.getBoundingClientRect();
        const popupWidth = 320;
        const margin = 10;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // חישוב מיקום אופקי
        let left = rect.right + margin;
        if (left + popupWidth > viewportWidth - margin) {
            // אם אין מקום מימין - הצג משמאל
            left = rect.left - popupWidth - margin;
        }
        if (left < margin) {
            left = margin;
        }

        // חישוב מיקום אנכי
        let top = rect.top;
        const popupHeight = Math.min(
            window.innerHeight * 0.8,
            600
        );
        if (top + popupHeight > viewportHeight - margin) {
            top = viewportHeight - popupHeight - margin;
        }
        if (top < margin) {
            top = margin;
        }

        popup.style.top = `${top}px`;
        popup.style.left = `${left}px`;
        popup.style.transform = 'none';
    }

    async checkPositionAvailability() {
        const startPositionInput =
            document.getElementById('equipmentStartPosition');
        const sizeUnitsInput =
            document.getElementById('equipmentSizeUnits');
        const rackId =
            document.getElementById('equipmentRackId').value;
        // תיקון: קריאה מהשדה הנסתר שמכיל את הקוד האמיתי (PT/RG)
        const dataCenterType =
            document.getElementById('equipmentDataCenterTypeInternal').value;
        const submitBtn =
            document.getElementById('equipmentEditSubmitBtn');
        const errorMessageElement =
            document.getElementById('positionErrorMessage');

        if (!startPositionInput || !sizeUnitsInput ||
            !rackId || !dataCenterType) return;

        const startPosition = parseInt(startPositionInput.value);
        const sizeUnits = parseInt(sizeUnitsInput.value);

        if (isNaN(startPosition) || isNaN(sizeUnits)) {
            startPositionInput.setCustomValidity('');
            if (errorMessageElement) {
                errorMessageElement.textContent = '';
                errorMessageElement.classList.remove('show');
            }
            return;
        }

        const newRackIdGroup = document.getElementById('newRackIdGroup');
        const newRackIdSelect = document.getElementById('newRackIdSelect');
        const isEditMode = newRackIdGroup &&
            newRackIdGroup.style.display !== 'none';
        const targetRackId = (isEditMode && newRackIdSelect?.value)
            ? newRackIdSelect.value
            : rackId;

        const originalStartPosition =
            document.getElementById('originalStartPosition').value;
        const isEdit = originalStartPosition !== '';

        const endPosition = startPosition + sizeUnits - 1; // endPosition = U עליון
        const rackLimit = this.getRackUSize(targetRackId);
        if (startPosition <= 0 || startPosition > rackLimit ||
            endPosition > rackLimit || sizeUnits <= 0) {
            const msg = `הציוד חורג מגודל הארון (${rackLimit}U)`;
            startPositionInput.setCustomValidity(msg);
            if (errorMessageElement) {
                errorMessageElement.textContent = msg;
                errorMessageElement.classList.add('show');
                errorMessageElement.style.display = 'flex';
            }
            if (submitBtn) submitBtn.disabled = true;
            return;
        }

        try {
            let checkUrl = `/DataCenter/CheckUPositionsAvailability` +
                `?rackId=${encodeURIComponent(targetRackId)}` +
                `&dataCenterType=${dataCenterType}` +
                `&startPosition=${startPosition}` +
                `&sizeUnits=${sizeUnits}`;

            if (isEdit && targetRackId === rackId) {
                const origName =
                    document.getElementById('originalEquipment').value;
                if (originalStartPosition && origName) {
                    checkUrl +=
                        `&originalStartPosition=${originalStartPosition}` +
                        `&originalEquipment=${encodeURIComponent(origName)}`;
                }
            }

            const response = await fetch(checkUrl);
            const data = await response.json();

            if (!response.ok) {
                const msg = data.error || 'שגיאה בבדיקת מיקום';
                startPositionInput.setCustomValidity(msg);
                if (errorMessageElement) {
                    errorMessageElement.textContent = msg;
                    errorMessageElement.classList.add('show');
                    errorMessageElement.style.display = 'flex';
                }
                if (submitBtn) submitBtn.disabled = true;
                return;
            }

            if (!data.isAvailable) {
                const msg = data.error
                    || (data.reason === 'overflow'
                        ? `הציוד חורג מגודל הארון (${this.getRackUSize(targetRackId)}U)`
                        : `מיקום U${startPosition}–U${endPosition}` +
                          ` בארון ${this.getRackName(targetRackId)} תפוס`);
                startPositionInput.setCustomValidity(msg);
                if (errorMessageElement) {
                    errorMessageElement.textContent = msg;
                    errorMessageElement.classList.add('show');
                    errorMessageElement.style.display = 'flex';
                }
                if (submitBtn) submitBtn.disabled = true;
            } else {
                startPositionInput.setCustomValidity('');
                if (errorMessageElement) {
                    errorMessageElement.textContent = '';
                    errorMessageElement.classList.remove('show');
                }
                if (submitBtn) submitBtn.disabled = false;
            }

        } catch (error) {
            console.error('Error checking position availability:', error);
        }
    }

    /**
     * סגירת מודל הוספת/עריכת ציוד
     */
    closeEquipmentEditModal() {
        const modal = document.getElementById('equipmentEditModal');
        if (modal) modal.style.display = 'none';

        const preview = document.getElementById('rackPreviewPopup');
        if (preview) preview.remove();

        const errorMsg = document.getElementById('positionErrorMessage');
        if (errorMsg) {
            errorMsg.textContent = '';
            errorMsg.style.display = 'none';
        }
    }

    /**
    * הצגת תפריט פעולות לציוד
    * @param {Event} event - אירוע הלחיצה
    * @param {HTMLElement} equipmentElement - אלמנט הציוד
    */
    showEquipmentActions(event, equipmentElement) {
        event.preventDefault();
        event.stopPropagation();

        const position  = parseInt(equipmentElement.getAttribute('data-position')) || 0;
        const equipment = equipmentElement.querySelector('.model-name')?.textContent || '';

        let sizeUnits = 1;
        const sizeClass = Array.from(equipmentElement.classList)
            .find(cls => cls.startsWith('size-'));
        if (sizeClass) sizeUnits = parseInt(sizeClass.replace('size-', '')) || 1;

        const existingMenu = document.querySelector('.equipment-actions-menu');
        if (existingMenu) existingMenu.remove();

        const actionsMenu = document.createElement('div');
        actionsMenu.className = 'equipment-actions-menu';

        // הוסף כפתורי העתקה והעברה
        actionsMenu.innerHTML = `
            <button class="equipment-action-btn edit">
                <i class="fas fa-edit"></i> ערוך
            </button>
            <button class="equipment-action-btn move-cross-site">
                <i class="fas fa-exchange-alt"></i> העבר/העתק לאתר אחר
            </button>
            <button class="equipment-action-btn delete">
                <i class="fas fa-trash"></i> הסר
            </button>
        `;

        actionsMenu.querySelector('.edit')
            .addEventListener('click', e => {
                e.stopPropagation();
                this.editEquipmentItem(position, equipment, sizeUnits);
                actionsMenu.remove();
            });

        // העתקת ציוד
        /* actionsMenu.querySelector('.copy-equipment')
            .addEventListener('click', e => {
                e.stopPropagation();
                this.showCopyEquipmentModal(position, equipment, sizeUnits);
                actionsMenu.remove();
            });*/

        // העברה/העתקה בין אתרים
        actionsMenu.querySelector('.move-cross-site')
            .addEventListener('click', e => {
                e.stopPropagation();
                this.showCrossSiteModal(position, equipment, sizeUnits);
                actionsMenu.remove();
            });

        actionsMenu.querySelector('.delete')
            .addEventListener('click', e => {
                e.stopPropagation();
                this.confirmRemoveEquipment(position, equipment);
                actionsMenu.remove();
            });

        const rect = event.target.getBoundingClientRect();
        actionsMenu.style.cssText = `
            position:fixed; top:${rect.bottom + 5}px;
            left:${rect.left}px; z-index:10000;`;

        document.body.appendChild(actionsMenu);

        document.addEventListener('click', function closeMenu(e) {
            if (!actionsMenu.contains(e.target) && e.target !== event.target) {
                actionsMenu.remove();
                document.removeEventListener('click', closeMenu);
            }
        });
    }

    /**
     * פתיחת מודל העתקת ציוד (בתוך אותו אתר)
     */
    showCopyEquipmentModal(position, equipment, sizeUnits) {
        document.getElementById('copyEquipmentModal')?.remove();

        const sourceDC = this.currentDataCenter;
        const racksData = this.racksData[sourceDC] || {};
        const layouts = this._layoutRooms || {};

        // ── בניית רשימת ארונות כולל ריקים + שמות ידידותיים ──
        const buildRackOptions = (dcType) => {
            const racks = this.racksData[dcType] || {};
            const allRackIds = this.getAllRackIdsForDC(dcType);

            // ── מיון A-Z לפי שם תצוגה ──
            allRackIds.sort((a, b) => {
                const nameA = (this.getRackName(a) || a).trim();
                const nameB = (this.getRackName(b) || b).trim();
                return nameA.localeCompare(nameB, 'he', {
                    numeric: true,
                    sensitivity: 'base'
                });
            });

            // ── בנה options ──
            return allRackIds.map(id => {
                const displayName = this.getRackName(id);
                const uSize       = this.getRackUSize(id);
                const count       = (racks[id] || []).length;

                const label = `${displayName} · ${uSize}U · ${id}`;

                const countLabel = count > 0
                    ? ` (${count} ציודים)` : ' (ריק)';

                return `<option value="${dcType}:${this._escapeHtml(id, true)}">
                    ${this._escapeHtml(label)}${countLabel}
                </option>`;
            }).join('');
        };

        // בניית כל האפשרויות - אתר נוכחי + אתרים אחרים
        let allOptions = '';

        // ── אתר נוכחי ──
        const currentDCName = this._getDCDisplayName(sourceDC);
        allOptions += `<optgroup label="${currentDCName} (נוכחי)">`;
        allOptions += buildRackOptions(sourceDC);
        allOptions += '</optgroup>';

        // ── אתרים קלאסיים אחרים ──
        ['PT', 'RG'].forEach(dc => {
            if (dc === sourceDC) return;
            const dcName = this.getDataCenterDisplayName(dc);
            const opts = buildRackOptions(dc);
            if (opts) {
                allOptions += `<optgroup label="${dcName}">${opts}</optgroup>`;
            }
        });

        // ── אתרים דינמיים ──
        Object.entries(layouts).forEach(([roomId, roomData]) => {
            const dcKey  = `layout:${roomId}`;
            if (dcKey === sourceDC) return;
            const dcName = roomData?.siteName || roomId;
            const opts   = buildRackOptions(dcKey);
            if (opts) {
                allOptions += `<optgroup label="${dcName}">${opts}</optgroup>`;
            }
        });

        const modal = document.createElement('div');
        modal.id = 'copyEquipmentModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '99999';
        modal.innerHTML = `
            <div class="modal-content" style="max-width:1100px; width:96%; direction:rtl;">
                <div class="modal-header" style="background:linear-gradient(135deg,#6366f1,#8b5cf6); color:white; border-radius:8px 8px 0 0;">
                    <h3 style="color:white; margin:0;">
                        <i class="fas fa-copy"></i>
                        העתק ציוד: ${this._escapeHtml(equipment)}
                    </h3>
                    <button class="modal-close" style="color:white; filter:brightness(2);"
                            onclick="document.getElementById('copyEquipmentModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body" style="padding:16px; display:flex; direction:rtl; gap:12px; align-items:flex-start;">
                    <div id="copySourceRackPreview"></div>
                    <div style="flex:1; min-width:280px;">
                    <div style="background:#f0f4ff; border-radius:8px; padding:12px; margin-bottom:16px; font-size:0.88rem; color:#555;">
                        <i class="fas fa-info-circle" style="color:#6366f1;"></i>
                        המקור <strong>${this._escapeHtml(equipment)}</strong>
                        ישאר במקומו. עותק חדש ייווצר בארון היעד.
                        <div style="margin-top:8px; color:#1e3a8a;">
                            <div><strong>ארון מקור:</strong>
                                ${this._escapeHtml(this.getRackName(this.currentRack?.id))}
                                · ${this.getRackUSize(this.currentRack?.id)}U
                                · מזהה ${this._escapeHtml(this.currentRack?.id || '')}
                            </div>
                            <div><strong>אתר מקור:</strong>
                                ${this._escapeHtml(this._getDCDisplayName(sourceDC))}
                            </div>
                            <div id="copyTargetSummary"><strong>ארון יעד:</strong> טרם נבחר</div>
                        </div>
                    </div>

                    <!-- בחירת ארון יעד -->
                    <div class="form-group" style="margin-bottom:14px;">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            <i class="fas fa-server" style="color:#6366f1;"></i>
                            ארון יעד:
                        </label>
                        <select id="copyTargetRackId" 
                                style="width:100%; padding:8px; border:1px solid #ced4da; border-radius:4px;">
                            <option value="">-- בחר ארון --</option>
                            ${allOptions}
                        </select>
                        <small id="copyTargetDCLabel" style="color:#666; margin-top:4px; display:block;"></small>
                    </div>

                    <!-- מיקום יעד -->
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-bottom:14px;">
                        <div class="form-group">
                            <label style="font-weight:600; display:block; margin-bottom:6px;">
                                מיקום U יעד:
                            </label>
                            <input type="number" id="copyTargetPosition" 
                                min="1" max="${this.getRackUSize(this.currentRack?.id) || 52}" value="${position}"
                                style="width:100%; padding:8px; border:1px solid #ced4da; border-radius:4px;">
                        </div>
                        <div class="form-group">
                            <label style="font-weight:600; display:block; margin-bottom:6px;">
                                גודל (U):
                            </label>
                            <input type="number" id="copyTargetSize" 
                                min="1" max="${this.getRackUSize(this.currentRack?.id) || 52}" value="${sizeUnits}"
                                style="width:100%; padding:8px; border:1px solid #ced4da; border-radius:4px;">
                        </div>
                    </div>

                    <!-- שם חדש (אופציונלי) -->
                    <div class="form-group">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            שם לציוד המועתק (ריק = אותו שם):
                        </label>
                        <input type="text" id="copyTargetName" 
                            placeholder="${this._escapeHtml(equipment)}"
                            style="width:100%; padding:8px; border:1px solid #ced4da; border-radius:4px;">
                    </div>

                    <!-- הודעת שגיאה -->
                    <div id="copyEquipmentError" style="display:none; color:#dc2626;
                        background:#fff5f5; border:1px solid #fca5a5;
                        border-radius:6px; padding:10px; margin-top:12px;
                        font-size:0.88rem;">
                    </div>
                    </div>
                    <div id="copyTargetRackPreview"></div>
                </div>
                <div class="modal-footer">
                    <button class="btn-cancel"
                            onclick="document.getElementById('copyEquipmentModal').remove()">
                        <i class="fas fa-times"></i> ביטול
                    </button>
                    <button class="btn-primary"
                            onclick="dataCenterManager._executeCopyEquipmentFromModal(
                                '${this._escapeHtml(this.currentRack?.id, true)}',
                                '${this._escapeHtml(this.currentDataCenter, true)}',
                                ${position},
                                '${this._escapeHtml(equipment, true)}'
                            )">
                        <i class="fas fa-copy"></i> העתק
                    </button>
                </div>
            </div>`;

        document.body.appendChild(modal);
        modal.style.display = 'flex';

        this._movePreviewContext = {
            mode: 'copy',
            sourceHostId: 'copySourceRackPreview',
            targetHostId: 'copyTargetRackPreview',
            sourceDC,
            sourceRackId: this.currentRack?.id,
            sourcePosition: position,
            sourceSize: sizeUnits,
            equipment,
            removeFromSource: false,
            readTarget: () => {
                const parsed = this._parseCopyTargetValue(
                    document.getElementById('copyTargetRackId')?.value);
                return {
                    dcType: parsed.dcType || sourceDC,
                    rackId: parsed.rackId,
                    position: parseInt(document.getElementById('copyTargetPosition')?.value) || 0,
                    size: parseInt(document.getElementById('copyTargetSize')?.value) || sizeUnits,
                    name: document.getElementById('copyTargetName')?.value?.trim() || equipment
                };
            }
        };
        const refreshCopyPreview = () => this._paintMoveRackPreviews();
        ['copyTargetPosition', 'copyTargetSize', 'copyTargetName'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', refreshCopyPreview);
        });
        this._paintMoveRackPreviews();

        // ── מאזין: עדכון label של DC בבחירת ארון ──
        document.getElementById('copyTargetRackId')
            ?.addEventListener('change', (e) => {
                const selectedOption = e.target.selectedOptions[0];
                const groupLabel = selectedOption?.closest('optgroup')?.label || '';
                const labelEl = document.getElementById('copyTargetDCLabel');
                if (labelEl && groupLabel) {
                    labelEl.textContent = `אתר: ${groupLabel}`;
                }
                const rackId = this._parseCopyTargetValue(e.target.value).rackId;
                const summaryEl = document.getElementById('copyTargetSummary');
                if (summaryEl) {
                    summaryEl.innerHTML = rackId
                        ? `<strong>ארון יעד:</strong> ${this._escapeHtml(this.getRackName(rackId))} · ${this.getRackUSize(rackId)}U · מזהה ${this._escapeHtml(rackId)}`
                        : '<strong>ארון יעד:</strong> טרם נבחר';
                }
                const uLimit = this.getRackUSize(rackId) || 42;
                const posInput = document.getElementById('copyTargetPosition');
                const sizeInput = document.getElementById('copyTargetSize');
                if (posInput) posInput.max = String(uLimit);
                if (sizeInput) sizeInput.max = String(uLimit);
                refreshCopyPreview();
            });
    }

    async _executeCopyEquipmentFromModal(sourceRackId, sourceDataCenterType,
                                        sourcePosition, sourceEquipment) {
        const rackSelect  = document.getElementById('copyTargetRackId');
        const targetValue = rackSelect?.value?.trim();

        if (!targetValue) {
            const errorEl = document.getElementById('copyEquipmentError');
            if (errorEl) {
                errorEl.textContent = 'יש לבחור ארון יעד';
                errorEl.style.display = 'block';
            }
            return;
        }

        // *** תיקון: פיצול DC:RackId ישירות מהערך ***
        let targetDC, targetRackId;

        if (targetValue.startsWith('layout:')) {
            // "layout:roomId:rackId"
            const withoutPrefix = targetValue.slice('layout:'.length);
            const colonIdx = withoutPrefix.indexOf(':');
            if (colonIdx < 0) return;
            targetDC     = `layout:${withoutPrefix.substring(0, colonIdx)}`;
            targetRackId = withoutPrefix.substring(colonIdx + 1);
        } else {
            // "PT:B1" או "RG:B1-2"
            const colonIdx = targetValue.indexOf(':');
            if (colonIdx < 0) return;
            targetDC     = targetValue.substring(0, colonIdx);
            targetRackId = targetValue.substring(colonIdx + 1);
        }

        const targetPosition = parseInt(document.getElementById('copyTargetPosition')?.value);
        const targetSize     = parseInt(document.getElementById('copyTargetSize')?.value);
        const targetName     = document.getElementById('copyTargetName')?.value?.trim() || '';
        const errorEl        = document.getElementById('copyEquipmentError');

        if (!targetRackId || !targetPosition || !targetSize) {
            if (errorEl) {
                errorEl.textContent = 'יש למלא את כל השדות הנדרשים';
                errorEl.style.display = 'block';
            }
            return;
        }

        const targetEndPos   = targetPosition + targetSize - 1;
        const targetLimit    = this.getRackUSize(targetRackId) || 42;
        if (targetPosition < 1 || targetSize <= 0 || targetEndPos > targetLimit) {
            if (errorEl) {
                errorEl.innerHTML = `
                    <i class="fas fa-exclamation-triangle"></i>
                    הציוד חורג מגודל הארון (${targetLimit}U):
                    מיקום U${targetPosition}–U${targetEndPos}
                    בארון ${this._escapeHtml(this.getRackName(targetRackId))}
                    (${this._escapeHtml(targetRackId)})`;
                errorEl.style.display = 'block';
            }
            return;
        }

        // בדיקת חפיפות
        const targetRackData = this.normalizeEquipmentList(
            this.racksData[targetDC]?.[targetRackId] || []);

        const conflicts = targetRackData.filter(item => {
            const itemStart = item.startPosition || 0;
            const itemSize  = item.size_units || 1;
            const itemEnd   = itemStart + itemSize - 1;
            return targetPosition <= itemEnd && targetEndPos >= itemStart;
        });

        if (conflicts.length > 0) {
            const conflictNames = conflicts
                .map(i => i.equipment || i.Equipment || 'ציוד לא ידוע')
                .join(', ');
            if (errorEl) {
                errorEl.innerHTML = `
                    <i class="fas fa-exclamation-triangle"></i>
                    מיקום U${targetPosition}–U${targetEndPos} תפוס בארון
                    ${this._escapeHtml(this.getRackName(targetRackId))}
                    (${this._escapeHtml(targetRackId)})
                    על ידי: <strong>${conflictNames}</strong>`;
                errorEl.style.display = 'block';
            }
            return;
        }

        document.getElementById('copyEquipmentModal')?.remove();

        try {
            const response = await fetch('/DataCenter/CopyEquipment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sourceRackId,
                    sourceDataCenterType,
                    sourceStartPosition:  sourcePosition,
                    sourceEquipment,
                    targetRackId,
                    targetDataCenterType: targetDC,
                    targetStartPosition:  targetPosition,
                    targetSizeUnits:      targetSize,
                    targetEquipment:      targetName
                })
            });

            const data = await response.json();

            if (data.success) {
                this._notify(data.message, 'success');

                if (!this.racksData[targetDC])
                    this.racksData[targetDC] = {};
                if (!this.racksData[targetDC][targetRackId])
                    this.racksData[targetDC][targetRackId] = [];

                this.racksData[targetDC][targetRackId].push({
                    startPosition: targetPosition,
                    size_units:    targetSize,
                    equipment:     targetName || sourceEquipment,
                    type:          this.determineEquipmentType(targetName || sourceEquipment)
                });

                await this.showRackDetails(this.currentRack?.id);
            } else {
                this._notify(`שגיאה: ${data.error}`, 'error');
            }
        } catch (error) {
            console.error('Error copying equipment:', error);
            this._notify(`שגיאה בהעתקת ציוד: ${error.message}`, 'error');
        }
    }

    /**
     * ביצוע העתקת ציוד
     */
    async _executeCopyEquipment(sourceRackId, sourceDataCenterType, 
                                sourcePosition, sourceEquipment) {
        const targetRackId   = document.getElementById('copyTargetRackId')?.value;
        const targetPosition = parseInt(document.getElementById('copyTargetPosition')?.value);
        const targetSize     = parseInt(document.getElementById('copyTargetSize')?.value);
        const targetName     = document.getElementById('copyTargetName')?.value?.trim() || '';

        if (!targetRackId || !targetPosition || !targetSize) {
            this._notify('יש למלא את כל השדות הנדרשים', 'warning');
            return;
        }

        document.getElementById('copyEquipmentModal')?.remove();

        try {
            const response = await fetch('/DataCenter/CopyEquipment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sourceRackId,
                    sourceDataCenterType,
                    sourceStartPosition: sourcePosition,
                    sourceEquipment,
                    targetRackId,
                    targetDataCenterType: sourceDataCenterType,
                    targetStartPosition: targetPosition,
                    targetSizeUnits: targetSize,
                    targetEquipment: targetName
                })
            });

            const data = await response.json();

            if (data.success) {
                this._notify(data.message, 'success');

                // עדכון קאש מקומי
                if (!this.racksData[sourceDataCenterType]) 
                    this.racksData[sourceDataCenterType] = {};
                if (!this.racksData[sourceDataCenterType][targetRackId])
                    this.racksData[sourceDataCenterType][targetRackId] = [];

                this.racksData[sourceDataCenterType][targetRackId].push({
                    startPosition: targetPosition,
                    size_units:    targetSize,
                    equipment:     targetName || sourceEquipment,
                    type:          this.determineEquipmentType(targetName || sourceEquipment)
                });

                // רענון תצוגה
                await this.showRackDetails(this.currentRack?.id);
            } else {
                this._notify(`שגיאה: ${data.error}`, 'error');
            }
        } catch (error) {
            console.error('Error copying equipment:', error);
            this._notify(`שגיאה בהעתקת ציוד: ${error.message}`, 'error');
        }
    }

    /**
     * טעינת רשימת האתרים הדינמיים מהשרת
     * @returns {Promise<Object>} - מפה של roomId → roomData
     */
    async fetchLayoutRooms() {
        try {
            const response = await fetch('/DataCenter/GetRoomLayouts', {
                credentials: 'include'
            });
            if (!response.ok) return {};

            const data = await response.json();
            if (!data.success || !Array.isArray(data.rooms)) return {};

            return this.syncLayoutCaches(data.rooms);

        } catch (error) {
            console.warn('[LayoutRooms] Could not fetch:', error);
            this._layoutRooms = {};
            return {};
        }
    }

    /**
     * בניית רשימת אתרים לסלקטור - כולל אתרים דינמיים
     * @param {string} excludeDC - אתר לא לכלול (האתר הנוכחי)
     * @returns {string} - HTML של options
     */
    _buildSiteOptions(excludeDC = '') {
        // הסר את הפרמטר excludeDC לחלוטין — אל תחריג שום אתר
        const defaultSelected = this.currentDataCenter || '';
        
        let html = '';
        const classic = [
            { value: 'PT', label: 'פתח תקווה (PT)' },
            { value: 'RG', label: 'רמת גן (RG)' }
        ];
        classic.forEach(site => {
            html += `<option value="${site.value}"
                ${site.value === defaultSelected ? 'selected' : ''}>
                ${site.label}
            </option>`;
        });

        // ── אתרים דינמיים ──
        const layouts = this._layoutRooms;
        if (layouts && typeof layouts === 'object') {
            const layoutEntries = Object.entries(layouts);
            if (layoutEntries.length > 0) {
                html += `<option disabled>──────────────</option>`;
                layoutEntries.forEach(([roomId, roomData]) => {
                    const dcVal = `layout:${roomId}`;
                    const label = roomData?.siteName || roomId;
                    html += `<option value="${dcVal}"
                        ${dcVal === defaultSelected ? 'selected' : ''}>
                        ${label}
                    </option>`;
                });
            }
        }

        return html;
    }

    _getRackDisplayName(dcType, rackId) {
        if (!rackId) return '';

        if (this._rackNameById?.[rackId]) {
            return this._rackNameById[rackId];
        }

        if (!dcType?.startsWith('layout:')) {
            return rackId;
        }

        const layoutId = dcType.substring('layout:'.length);

        const layouts = [
            ...(Array.isArray(this.layoutRooms) ? this.layoutRooms : []),
            ...Object.values(this._layoutRooms || {}),
            ...(Array.isArray(this.layouts) ? this.layouts : [])
        ];

        const layout = layouts.find(
            item => item && String(item.id) === layoutId
        );

        if (!layout) return rackId;

        for (const row of (layout.rows || [])) {
            const rack = (row.racks || []).find(
                r => String(r.id) === String(rackId)
            );

            if (rack) {
                if (typeof this.rackDisplayName === 'function') {
                    return this.rackDisplayName(row, rack);
                }
                return rack.label || rack.name || rackId;
            }
        }

        return rackId;
    }

    /**
     * פתיחת מודל העברה/העתקה בין אתרים
     * תומך: העברה (מחיקת מקור) + העתקה (שמירת מקור)
     */
    showCrossSiteModal(position, equipment, sizeUnits) {
        document.getElementById('crossSiteModal')?.remove();

        const currentSiteName = this._getDCDisplayName(this.currentDataCenter);
        const currentRackName = this._getRackDisplayName(
            this.currentDataCenter,
            this.currentRack?.id
        );
        const otherSite     = currentSiteName;

        // בניית רשימת ארונות שני האתרים
        const buildRackOptions = (dcType, selectedRack = '') => {
            const racks = this.racksData[dcType] || {};
            return Object.keys(racks).sort()
                .map(id => `<option value="${id}" 
                    ${id === selectedRack ? 'selected' : ''}>${id}</option>`)
                .join('');
        };

        const modal = document.createElement('div');
        modal.id    = 'crossSiteModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '99999';

        modal.innerHTML = `
            <div class="modal-content" 
                style="max-width:1100px; width:96%; direction:rtl;">

                <!-- כותרת -->
                <div class="modal-header" 
                    style="background:linear-gradient(135deg,#0ea5e9,#6366f1);
                            color:white; border-radius:8px 8px 0 0;">
                    <h3 style="color:white; margin:0;">
                        <i class="fas fa-exchange-alt"></i>
                        העברה / העתקה בין אתרים
                    </h3>
                    <button class="modal-close" 
                            style="color:white; filter:brightness(2);"
                            onclick="document.getElementById('crossSiteModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="modal-body" style="padding:16px; display:flex; direction:rtl; gap:12px; align-items:flex-start;">
                    <div id="crossSourceRackPreview"></div>
                    <div style="flex:1; min-width:300px;">

                    <!-- פרטי ציוד מקור -->
                    <div style="
                        background:#f0f9ff;
                        border:1px solid #bae6fd;
                        border-radius:8px;
                        padding:12px 16px;
                        margin-bottom:18px;
                        font-size:0.9rem;
                    ">
                        <div style="font-weight:700; color:#0369a1; margin-bottom:4px;">
                            <i class="fas fa-server"></i> ציוד מקור
                        </div>
                        <div style="color:#0c4a6e;">
                            <strong>${this._escapeHtml(equipment)}</strong>
                            | אתר: <strong>${currentSiteName}</strong>
                            | ארון: <strong>${this._escapeHtml(currentRackName)}</strong>
                            · מזהה ${this._escapeHtml(this.currentRack?.id || '')}
                            | U${position} | ${sizeUnits}U
                        </div>
                        <div id="crossSiteTargetSummary" style="margin-top:8px; color:#0c4a6e;">
                            <strong>יעד:</strong> טרם נבחר
                        </div>
                    </div>

                    <!-- בחירת סוג פעולה -->
                    <div style="
                        display:grid;
                        grid-template-columns:1fr 1fr;
                        gap:12px;
                        margin-bottom:18px;
                    ">
                        <!-- העברה -->
                        <label style="
                            border:2px solid #e5e7eb;
                            border-radius:8px;
                            padding:14px;
                            cursor:pointer;
                            transition:border-color 0.2s;
                            display:flex;
                            flex-direction:column;
                            gap:6px;
                        " id="actionMoveLabel">
                            <div style="display:flex; align-items:center; gap:8px;">
                                <input type="radio" name="crossSiteAction" 
                                    value="move" id="actionMove" checked
                                    onchange="dataCenterManager
                                        ._updateCrossSiteActionStyle()">
                                <strong style="color:#dc2626;">
                                    <i class="fas fa-arrow-right"></i>
                                    העברה
                                </strong>
                            </div>
                            <small style="color:#6b7280; font-size:0.8rem;">
                                הציוד יוסר מהמקור ויועבר ליעד
                            </small>
                        </label>

                        <!-- העתקה -->
                        <label style="
                            border:2px solid #e5e7eb;
                            border-radius:8px;
                            padding:14px;
                            cursor:pointer;
                            transition:border-color 0.2s;
                            display:flex;
                            flex-direction:column;
                            gap:6px;
                        " id="actionCopyLabel">
                            <div style="display:flex; align-items:center; gap:8px;">
                                <input type="radio" name="crossSiteAction" 
                                    value="copy" id="actionCopy"
                                    onchange="dataCenterManager
                                        ._updateCrossSiteActionStyle()">
                                <strong style="color:#16a34a;">
                                    <i class="fas fa-copy"></i>
                                    העתקה
                                </strong>
                            </div>
                            <small style="color:#6b7280; font-size:0.8rem;">
                                המקור נשמר, עותק חדש נוצר ביעד
                            </small>
                        </label>
                    </div>

                    <!-- בחירת אתר יעד -->
                    <div class="form-group" style="margin-bottom:14px;">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            <i class="fas fa-building" style="color:#6366f1;"></i>
                            אתר יעד:
                        </label>
                        <select id="crossSiteTargetDC" 
                                onchange="dataCenterManager._onCrossSiteDCChange()"
                                style="width:100%; padding:8px; border:1px solid #ced4da; border-radius:4px;">
                            ${this._buildSiteOptions('')} 
                        </select>
                    </div>

                    <!-- בחירת ארון יעד -->
                    <div class="form-group" style="margin-bottom:14px;">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            <i class="fas fa-server" style="color:#6366f1;"></i>
                            ארון יעד:
                        </label>
                        <select id="crossSiteTargetRack"
                                onchange="dataCenterManager._onCrossSiteRackChange()"
                                style="width:100%; padding:8px; 
                                    border:1px solid #ced4da; border-radius:4px;">
                            <option value="">טוען ארונות...</option>
                        </select>
                    </div>

                    <!-- מיקום + גודל -->
                    <div style="display:grid; grid-template-columns:1fr 1fr; 
                                gap:12px; margin-bottom:14px;">
                        <div class="form-group">
                            <label style="font-weight:600; display:block; 
                                        margin-bottom:6px;">
                                מיקום U יעד:
                            </label>
                            <input type="number" id="crossSiteTargetPos"
                                min="1" max="52" value="${position}"
                                style="width:100%; padding:8px; 
                                        border:1px solid #ced4da; border-radius:4px;">
                        </div>
                        <div class="form-group">
                            <label style="font-weight:600; display:block; 
                                        margin-bottom:6px;">
                                גודל (U):
                            </label>
                            <input type="number" id="crossSiteTargetSize"
                                min="1" max="52" value="${sizeUnits}"
                                style="width:100%; padding:8px; 
                                        border:1px solid #ced4da; border-radius:4px;">
                        </div>
                    </div>

                    <!-- שם חדש (אופציונלי) -->
                    <div class="form-group">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            שם לציוד ביעד (ריק = אותו שם):
                        </label>
                        <input type="text" id="crossSiteTargetName"
                            placeholder="${this._escapeHtml(equipment)}"
                            style="width:100%; padding:8px; 
                                    border:1px solid #ced4da; border-radius:4px;">
                    </div>

                    <!-- הודעת שגיאה -->
                    <div id="crossSiteError" style="
                        display:none;
                        color:#dc2626;
                        background:#fff5f5;
                        border:1px solid #fca5a5;
                        border-radius:6px;
                        padding:10px;
                        margin-top:12px;
                        font-size:0.88rem;
                    "></div>
                    <div style="margin-top:12px; font-size:0.75rem; color:#667085; line-height:1.5;">
                        מסגרת כתומה — הציוד שנבחר.
                        סגול — המיקום החדש בארון היעד.
                        אדום — המיקום תפוס או חורג מגודל הארון.
                    </div>
                    </div>
                    <div id="crossTargetRackPreview"></div>
                </div>

                <div class="modal-footer">
                    <button class="btn-cancel"
                            onclick="document.getElementById('crossSiteModal').remove()">
                        <i class="fas fa-times"></i> ביטול
                    </button>
                    <button class="btn-primary" id="crossSiteSubmitBtn"
                            onclick="dataCenterManager._executeCrossSiteAction(
                                '${this.currentRack?.id}',
                                '${this.currentDataCenter}',
                                ${position},
                                '${this._escapeHtml(equipment, true)}',
                                ${sizeUnits}
                            )">
                        <i class="fas fa-exchange-alt"></i> בצע
                    </button>
                </div>
            </div>`;

        document.body.appendChild(modal);
        modal.style.display = 'flex';
        
        // *** טעינה מקדימה של אתרים דינמיים ברקע ***
        const layouts = this._layoutRooms || {};
        Object.entries(layouts).forEach(([roomId]) => {
            const dcKey = `layout:${roomId}`;
            if (!this.racksData[dcKey] || 
                Object.keys(this.racksData[dcKey]).length === 0) {
                this.loadRacksData(dcKey).catch(e => 
                    console.warn(`Preload ${dcKey} failed:`, e)
                );
            }
        });

        this._movePreviewContext = {
            mode: 'cross',
            sourceHostId: 'crossSourceRackPreview',
            targetHostId: 'crossTargetRackPreview',
            sourceDC: this.currentDataCenter,
            sourceRackId: this.currentRack?.id,
            sourcePosition: position,
            sourceSize: sizeUnits,
            equipment,
            removeFromSource: true,
            readTarget: () => ({
                dcType: document.getElementById('crossSiteTargetDC')?.value || '',
                rackId: document.getElementById('crossSiteTargetRack')?.value || '',
                position: parseInt(document.getElementById('crossSiteTargetPos')?.value) || 0,
                size: parseInt(document.getElementById('crossSiteTargetSize')?.value) || sizeUnits,
                name: document.getElementById('crossSiteTargetName')?.value?.trim() || equipment
            })
        };
        const refreshCrossPreview = () => this._paintMoveRackPreviews();
        ['crossSiteTargetPos', 'crossSiteTargetSize', 'crossSiteTargetName'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', refreshCrossPreview);
        });

        // טעינת ארונות של אתר היעד הנוכחי
        this._onCrossSiteDCChange();
        this._updateCrossSiteActionStyle();
        this._paintMoveRackPreviews();
    }

    /**
     * פתיחת מודל החלפת ארונות (Swap)
     * @param {string} sourceRackId - ארון מקור
     */
    showSwapRackModal(sourceRackId) {
        document.getElementById('swapRackModal')?.remove();

        const sourceDC   = this.currentDataCenter;
        const sourceDisplayName = this.getRackName(sourceRackId);
        const uSize             = this.getRackUSize(sourceRackId);
        const displayTitle      = (sourceDisplayName &&
                                sourceDisplayName !== sourceRackId)
            ? `${sourceDisplayName} · ${uSize}U`
            : sourceRackId;

        const sourceName  = this._getDCDisplayName(sourceDC);
        const rackData    = this.racksData[sourceDC]?.[sourceRackId] || [];
        const equipCount  = rackData.length;

        const modal = document.createElement('div');
        modal.id = 'swapRackModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '99999';
        modal.innerHTML = `
            <div class="modal-content"
                style="max-width:560px; width:95%; direction:rtl;">

                <div class="modal-header"
                    style="background:linear-gradient(135deg,#8b5cf6,#6366f1);
                            color:white; border-radius:8px 8px 0 0;">
                    <h3 style="color:white; margin:0;">
                        <i class="fas fa-exchange-alt"></i>
                        החלפת ארונות (Swap)
                    </h3>
                    <button class="modal-close"
                            style="color:white; filter:brightness(2);"
                            onclick="document.getElementById('swapRackModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="modal-body" style="padding:20px;">

                    <!-- תצוגת מקור + יעד -->
                    <div style="background:#f5f3ff; border:1px solid #c4b5fd;
                                border-radius:8px; padding:14px; margin-bottom:18px;
                                text-align:center;">
                        <div style="display:flex; align-items:center;
                                    justify-content:center; gap:12px;
                                    font-size:0.95rem;">
                            <div style="background:#ede9fe; border:2px solid #7c3aed;
                                        border-radius:6px; padding:8px 14px;
                                        font-weight:700; color:rgb(31,41,55);">
                                <i class="fas fa-server" style="color:#7c3aed;"></i>
                                ${this._escapeHtml(displayTitle)}
                                <small style="display:block; color:#7c3aed;
                                            font-size:0.78rem;">
                                    ${equipCount} ציודים | ${sourceName}
                                </small>
                            </div>

                            <div style="font-size:1.5rem; color:#7c3aed;">⇄</div>

                            <div id="swapTargetPreview"
                                style="background:#f8f7ff;
                                        border:2px dashed #c4b5fd;
                                        border-radius:6px;
                                        padding:8px 14px;
                                        font-weight:700;
                                        color:#9ca3af;
                                        min-width:100px;">
                                <i class="fas fa-question-circle"></i>
                                בחר ארון ב
                            </div>
                        </div>
                        <p style="margin:10px 0 0; font-size:0.82rem; color:#6b7280;">
                            כל ציודי ארון א יעברו לארון ב,
                            וכל ציודי ארון ב יעברו לארון א
                        </p>
                    </div>

                    <!-- *** שלב 1: בחירת אתר יעד *** -->
                    <div class="form-group" style="margin-bottom:14px;">
                        <label style="font-weight:600; display:block;
                                    margin-bottom:6px;">
                            <i class="fas fa-building"
                            style="color:#7c3aed;"></i>
                            שלב 1 - בחר אתר יעד:
                        </label>
                        <select id="swapTargetDC"
                                style="width:100%; padding:9px;
                                    border:1px solid #ced4da;
                                    border-radius:4px;
                                    font-size:0.9rem;">
                            ${this._buildSiteOptions()}
                        </select>
                    </div>

                    <!-- *** שלב 2: בחירת ארון יעד *** -->
                    <div class="form-group" style="margin-bottom:14px;">
                        <label style="font-weight:600; display:block;
                                    margin-bottom:6px;">
                            <i class="fas fa-server"
                            style="color:#7c3aed;"></i>
                            שלב 2 - בחר ארון ב להחלפה:
                        </label>
                        <select id="swapTargetSelect"
                                style="width:100%; padding:9px;
                                    border:1px solid #ced4da;
                                    border-radius:4px;
                                    font-size:0.9rem;">
                            <option value="">-- בחר ארון --</option>
                        </select>
                    </div>

                    <div id="swapError"
                        style="display:none;
                                color:#dc2626;
                                background:#fff5f5;
                                border:1px solid #fca5a5;
                                border-radius:6px;
                                padding:10px;
                                margin-top:12px;
                                font-size:0.88rem;">
                    </div>
                </div>

                <div class="modal-footer">
                    <button class="btn-cancel"
                            onclick="document.getElementById(
                                'swapRackModal').remove()">
                        <i class="fas fa-times"></i> ביטול
                    </button>
                    <button class="btn-primary" id="swapSubmitBtn"
                            style="background:#7c3aed;
                                border-color:#7c3aed;"
                            onclick="dataCenterManager._executeSwapRacks(
                                '${this._escapeHtml(sourceRackId, true)}',
                                '${sourceDC}'
                            )">
                        <i class="fas fa-exchange-alt"></i>
                        החלף ארונות
                    </button>
                </div>
            </div>`;

        document.body.appendChild(modal);
        modal.style.display = 'flex';

        // ── מאזין: כשמשנים אתר - טען ארונות ──
        document.getElementById('swapTargetDC')
            ?.addEventListener('change', async (e) => {
                const targetDC   = e.target.value;
                const rackSelect =
                    document.getElementById('swapTargetSelect');
                const preview    =
                    document.getElementById('swapTargetPreview');

                if (!rackSelect) return;

                // איפוס preview
                if (preview) {
                    preview.innerHTML =
                        `<i class="fas fa-question-circle"></i> בחר ארון ב`;
                    preview.style.color       = '#9ca3af';
                    preview.style.borderStyle = 'dashed';
                    preview.style.background  = '#f8f7ff';
                    preview.style.borderColor = '#c4b5fd';
                }

                rackSelect.innerHTML =
                    '<option value="">טוען ארונות...</option>';

                if (!targetDC) {
                    rackSelect.innerHTML =
                        '<option value="">-- בחר אתר תחילה --</option>';
                    return;
                }

                // טען ארונות אם צריך
                if (!this.racksData[targetDC] ||
                    Object.keys(this.racksData[targetDC]).length === 0) {
                    try {
                        await this.loadRacksData(targetDC);
                    } catch (err) {
                        console.warn(
                            `Could not load ${targetDC}:`, err);
                        rackSelect.innerHTML =
                            '<option value="">שגיאה בטעינת ארונות</option>';
                        return;
                    }
                }

                const racks   = this.racksData[targetDC] || {};
                const rackIds = Object.keys(racks)
                    .filter(id =>
                        // הסתר את ארון המקור אם אותו אתר
                        !(id === sourceRackId && targetDC === sourceDC)
                    )
                    .sort((a, b) => {
                        const nameA = this.getRackName(a) || a;
                        const nameB = this.getRackName(b) || b;
                        return nameA.localeCompare(nameB, 'he', {
                            numeric: true, sensitivity: 'base'
                        });
                    });

                if (rackIds.length === 0) {
                    rackSelect.innerHTML =
                        '<option value="">אין ארונות זמינים</option>';
                    return;
                }

                rackSelect.innerHTML =
                    '<option value="">-- בחר ארון --</option>';

                rackIds.forEach(id => {
                    const displayName = this.getRackName(id);
                    const rackUSize   = this.getRackUSize(id);
                    const count       =
                        (racks[id] || []).length;

                    const label =
                        (displayName && displayName !== id)
                            ? `${displayName} · ${rackUSize}U`
                            : id;

                    const countLabel = count > 0
                        ? ` (${count} ציודים)` : ' (ריק)';

                    const opt = document.createElement('option');
                    opt.value       = id;
                    opt.textContent = label + countLabel;
                    rackSelect.appendChild(opt);
                });
            });

        // ── מאזין: כשמשנים ארון - עדכן preview ──
        document.getElementById('swapTargetSelect')
            ?.addEventListener('change', (e) => {
                const selectedId = e.target.value;
                const preview    =
                    document.getElementById('swapTargetPreview');
                const targetDCEl =
                    document.getElementById('swapTargetDC');
                const targetDC   =
                    targetDCEl?.value || sourceDC;

                if (!preview) return;

                if (!selectedId) {
                    preview.innerHTML =
                        `<i class="fas fa-question-circle"></i>
                        בחר ארון ב`;
                    preview.style.color       = '#9ca3af';
                    preview.style.borderStyle = 'dashed';
                    preview.style.background  = '#f8f7ff';
                    preview.style.borderColor = '#c4b5fd';
                    return;
                }

                const targetDisplayName =
                    this.getRackName(selectedId);
                const targetUSize =
                    this.getRackUSize(selectedId);
                const targetLabel =
                    (targetDisplayName &&
                    targetDisplayName !== selectedId)
                        ? `${targetDisplayName} · ${targetUSize}U`
                        : selectedId;

                const targetCount =
                    (this.racksData[targetDC]?.[selectedId] || [])
                        .length;

                preview.innerHTML = `
                    <i class="fas fa-server"
                    style="color:#7c3aed;"></i>
                    ${this._escapeHtml(targetLabel)}
                    <small style="display:block;
                                color:#7c3aed;
                                font-size:0.78rem;">
                        ${targetCount} ציודים
                    </small>`;

                preview.style.color       = '#1f2937';
                preview.style.borderStyle = 'solid';
                preview.style.borderColor = '#7c3aed';
                preview.style.background  = '#ede9fe';
            });

        // ── טריגר ראשוני: טען ארונות של האתר הנוכחי ──
        const dcSelect = document.getElementById('swapTargetDC');
        if (dcSelect) {
            dcSelect.dispatchEvent(new Event('change'));
        }
    }

    /**
     * ביצוע החלפת ארונות
     */
    async _executeSwapRacks(sourceRackId, sourceDataCenterType) {
        // *** תיקון: DC נלקח מ-swapTargetDC במקום מהערך המשולב ***
        const targetDCEl  =
            document.getElementById('swapTargetDC');
        const targetRackId =
            document.getElementById('swapTargetSelect')?.value;
        const targetDC    = targetDCEl?.value || sourceDataCenterType;

        const errorEl   = document.getElementById('swapError');
        const submitBtn = document.getElementById('swapSubmitBtn');

        if (!targetRackId) {
            if (errorEl) {
                errorEl.textContent = 'יש לבחור ארון ב';
                errorEl.style.display = 'block';
            }
            return;
        }

        if (!targetDC) {
            if (errorEl) {
                errorEl.textContent = 'יש לבחור אתר יעד';
                errorEl.style.display = 'block';
            }
            return;
        }

        if (errorEl) errorEl.style.display = 'none';

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML =
                '<i class="fas fa-spinner fa-spin"></i> מחליף...';
        }

        try {
            const response = await fetch('/DataCenter/SwapRacks', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rackAId:         sourceRackId,
                    dataCenterTypeA: sourceDataCenterType,
                    rackBId:         targetRackId,
                    dataCenterTypeB: targetDC
                })
            });

            const data = await response.json();

            if (data.success) {
                document.getElementById('swapRackModal')?.remove();
                this._notify(data.message, 'success');

                // ── עדכון קאש מקומי ──
                const tempA =
                    [...(this.racksData[sourceDataCenterType]
                        ?.[sourceRackId] || [])];
                const tempB =
                    [...(this.racksData[targetDC]
                        ?.[targetRackId] || [])];

                if (!this.racksData[sourceDataCenterType])
                    this.racksData[sourceDataCenterType] = {};
                if (!this.racksData[targetDC])
                    this.racksData[targetDC] = {};

                this.racksData[sourceDataCenterType][sourceRackId] =
                    tempB;
                this.racksData[targetDC][targetRackId] = tempA;

                // ── רענון תצוגה ──
                if (this.currentRack) {
                    await this.showRackDetails(this.currentRack.id);
                }

            } else {
                if (errorEl) {
                    errorEl.textContent =
                        data.error || 'שגיאה בהחלפת ארונות';
                    errorEl.style.display = 'block';
                }
            }
        } catch (error) {
            console.error('Error swapping racks:', error);
            if (errorEl) {
                errorEl.textContent = `שגיאה: ${error.message}`;
                errorEl.style.display = 'block';
            }
        } finally {
            if (submitBtn && document.body.contains(submitBtn)) {
                submitBtn.disabled = false;
                submitBtn.innerHTML =
                    '<i class="fas fa-exchange-alt"></i> החלף ארונות';
            }
        }
    }

    /**
     * עדכון סגנון כפתורי הפעולה
     */
    _updateCrossSiteActionStyle() {
        const isMove = document.getElementById('actionMove')?.checked;

        const moveLabel = document.getElementById('actionMoveLabel');
        const copyLabel = document.getElementById('actionCopyLabel');
        const submitBtn = document.getElementById('crossSiteSubmitBtn');

        if (moveLabel) {
            moveLabel.style.borderColor = isMove ? '#dc2626' : '#e5e7eb';
            moveLabel.style.background  = isMove ? '#fff5f5' : 'white';
        }
        if (copyLabel) {
            copyLabel.style.borderColor = !isMove ? '#16a34a' : '#e5e7eb';
            copyLabel.style.background  = !isMove ? '#f0fdf4' : 'white';
        }
        if (submitBtn) {
            submitBtn.innerHTML = isMove
                ? '<i class="fas fa-arrow-right"></i> העבר'
                : '<i class="fas fa-copy"></i> העתק';
            submitBtn.style.background     = isMove ? '#dc2626' : '#16a34a';
            submitBtn.style.borderColor    = isMove ? '#dc2626' : '#16a34a';
        }
        if (this._movePreviewContext?.mode === 'cross') {
            this._paintMoveRackPreviews();
        }
    }

    /**
     * עדכון רשימת ארונות כשמשנים אתר יעד
     */
    async _onCrossSiteDCChange() {
        const dcSelect   = document.getElementById('crossSiteTargetDC');
        const rackSelect = document.getElementById('crossSiteTargetRack');

        if (!dcSelect || !rackSelect) return;

        const targetDC = dcSelect.value;
        rackSelect.innerHTML = '<option value="">טוען...</option>';

        if (!targetDC) {
            rackSelect.innerHTML = '<option value="">בחר אתר</option>';
            this._paintMoveRackPreviews();
            return;
        }

        // *** תיקון: גם אם יש נתונים, בנה את הרשימה מחדש ***
        // הסר את תנאי הבדיקה "אם כבר יש נתונים דלג"
        if (!this.racksData[targetDC] ||
            Object.keys(this.racksData[targetDC]).length === 0) {
            try {
                rackSelect.innerHTML = '<option value="">טוען ארונות מהשרת...</option>';
                await this.loadRacksData(targetDC);
            } catch (err) {
                console.warn(`Could not load ${targetDC} racks:`, err);
                rackSelect.innerHTML = '<option value="">שגיאה בטעינת ארונות</option>';
                this._paintMoveRackPreviews();
                return;
            }
        }
        const racks   = this.racksData[targetDC] || {};
        let allRackIds = this.getAllRackIdsForDC(targetDC);

        if (allRackIds.length === 0) {
            rackSelect.innerHTML = '<option value="">אין ארונות זמינים</option>';
            this._paintMoveRackPreviews();
            return;
        }

        rackSelect.replaceChildren();

        const sortedIds = [...allRackIds].sort((a, b) => {
            const nameA = this.getRackName(a) || a;
            const nameB = this.getRackName(b) || b;
            return nameA.localeCompare(nameB, 'he', {
                numeric: true, sensitivity: 'base'
            });
        });

        sortedIds.forEach(id => {
            const displayName = this.getRackName(id);
            const uSize       = this.getRackUSize(id);
            const count       = Array.isArray(racks[id]) ? racks[id].length : 0;

            const label = `${displayName} · ${uSize}U · ${id}`;

            const countLabel = count > 0
                ? ` (${count} ציודים)` : ' (ריק)';

            const option = document.createElement('option');
            option.value       = id;
            option.textContent = label + countLabel;
            rackSelect.appendChild(option);
        });

        this._onCrossSiteRackChange();
    }

    /**
     * עדכון מגבלת U כשמשנים ארון יעד
     */
    _onCrossSiteRackChange() {
        const dcSelect   = document.getElementById('crossSiteTargetDC');
        const rackSelect = document.getElementById('crossSiteTargetRack');
        const posInput   = document.getElementById('crossSiteTargetPos');
        const sizeInput  = document.getElementById('crossSiteTargetSize');
        if (!dcSelect || !rackSelect || !posInput || !sizeInput) return;

        const targetDC   = dcSelect.value;
        const targetRack = rackSelect.value;
        const uLimit     = this.getRackUSize(targetRack) || 42;

        posInput.max  = String(uLimit);
        sizeInput.max = String(uLimit);

        const summary = document.getElementById('crossSiteTargetSummary');
        if (summary) {
            if (!targetRack) {
                summary.innerHTML = '<strong>יעד:</strong> טרם נבחר';
            } else {
                summary.innerHTML =
                    `<strong>יעד:</strong> אתר ${this._escapeHtml(this._getDCDisplayName(targetDC))}` +
                    ` | ארון ${this._escapeHtml(this.getRackName(targetRack))}` +
                    ` · ${uLimit}U · מזהה ${this._escapeHtml(targetRack)}`;
            }
        }

        this._paintMoveRackPreviews();
    }

    /**
     * ביצוע העברה / העתקה בין אתרים
     */
    async _executeCrossSiteAction(sourceRackId, sourceDataCenterType,
                                sourcePosition, sourceEquipment, sourceSizeUnits) {
        const isMove     = document.getElementById('actionMove')?.checked ?? true;
        const targetDC   = document.getElementById('crossSiteTargetDC')?.value;
        const targetRack = document.getElementById('crossSiteTargetRack')?.value;
        const targetPos  = parseInt(
            document.getElementById('crossSiteTargetPos')?.value);
        const targetSize = parseInt(
            document.getElementById('crossSiteTargetSize')?.value);
        const targetName = document.getElementById('crossSiteTargetName')
            ?.value?.trim() || '';

    
        const errorEl  = document.getElementById('crossSiteError');
        const submitBtn = document.getElementById('crossSiteSubmitBtn');

        // ולידציה
        if (!targetDC || !targetRack || !targetPos || !targetSize) {
            if (errorEl) {
                errorEl.textContent = 'יש למלא את כל השדות הנדרשים';
                errorEl.style.display = 'block';
            }
            return;
        }

        if (errorEl) errorEl.style.display = 'none';

        
        const targetEndPos   = targetPos + targetSize - 1;
        const targetLimit    = this.getRackUSize(targetRack) || 42;
        if (targetPos < 1 || targetSize <= 0 || targetEndPos > targetLimit) {
            if (errorEl) {
                errorEl.innerHTML = `
                    <i class="fas fa-exclamation-triangle"></i>
                    הציוד חורג מגודל הארון (${targetLimit}U):
                    מיקום U${targetPos}–U${targetEndPos}
                    בארון ${this._escapeHtml(this.getRackName(targetRack))}
                    (${this._escapeHtml(targetRack)})
                `;
                errorEl.style.display = 'block';
            }
            return;
        }

        // ── בדיקת זמינות U בארון היעד (בצד הלקוח) ──
        const targetRackData = this.normalizeEquipmentList(
            this.racksData[targetDC]?.[targetRack] || []);
        
        const conflicts = targetRackData.filter(item => {
            const itemStart = item.startPosition || 0;
            const itemSize  = item.size_units || 1;
            const itemEnd   = itemStart + itemSize - 1;
            return targetPos <= itemEnd && targetEndPos >= itemStart;
        });
        
        if (conflicts.length > 0) {
            const conflictNames = conflicts
                .map(i => i.equipment || i.Equipment || 'ציוד לא ידוע')
                .join(', ');
            
            const errorEl = document.getElementById('crossSiteError');
            if (errorEl) {
                errorEl.innerHTML = `
                    <i class="fas fa-exclamation-triangle"></i>
                    מיקום U${targetPos}–U${targetEndPos} תפוס בארון
                    ${this._escapeHtml(this.getRackName(targetRack))}
                    (${this._escapeHtml(targetRack)})
                    על ידי: <strong>${conflictNames}</strong>
                `;
                errorEl.style.display = 'block';
            }
            return; // עצור - אל תשלח לשרת
        }
        // נעל כפתור
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = 
                '<i class="fas fa-spinner fa-spin"></i> מבצע...';
        }

        try {
            let response, data;

            if (isMove) {
                // העברה: EditEquipment עם NewDataCenterType
                response = await fetch('/DataCenter/EditEquipment', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        rackId:               sourceRackId,
                        dataCenterType:       sourceDataCenterType,
                        originalStartPosition: sourcePosition,
                        originalEquipment:    sourceEquipment,
                        newRackId:            targetRack,
                        newDataCenterType:    targetDC,       // חדש
                        newStartPosition:     targetPos,
                        newSizeUnits:         targetSize,
                        newEquipment:         targetName || sourceEquipment
                    })
                });
            } else {
                // העתקה: CopyEquipment
                response = await fetch('/DataCenter/CopyEquipment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        sourceRackId,
                        sourceDataCenterType,
                        sourceStartPosition: sourcePosition,
                        sourceEquipment,
                        targetRackId:         targetRack,
                        targetDataCenterType: targetDC,
                        targetStartPosition:  targetPos,
                        targetSizeUnits:      targetSize,
                        targetEquipment:      targetName
                    })
                });
            }

            data = await response.json();

            if (data.success) {
                document.getElementById('crossSiteModal')?.remove();
                this._notify(data.message, 'success');

                // עדכון קאש מקומי - אתר יעד
                if (!this.racksData[targetDC])
                    this.racksData[targetDC] = {};
                if (!this.racksData[targetDC][targetRack])
                    this.racksData[targetDC][targetRack] = [];

                this.racksData[targetDC][targetRack].push({
                    startPosition: targetPos,
                    size_units:    targetSize,
                    equipment:     targetName || sourceEquipment,
                    type: this.determineEquipmentType(
                        targetName || sourceEquipment)
                });

                // עדכון קאש מקומי - הסרה מהמקור אם זו העברה
                if (isMove) {
                    const srcArr = this.racksData[sourceDataCenterType]?.[sourceRackId];
                    if (srcArr) {
                        const idx = srcArr.findIndex(i => {
                            const pos = i.startPosition || i.StartPosition || 0;
                            const nm  = i.equipment     || i.Equipment     || '';
                            return pos === sourcePosition &&
                                nm.toLowerCase() === sourceEquipment.toLowerCase();
                        });
                        if (idx !== -1) srcArr.splice(idx, 1);
                    }
                }

                // רענון תצוגת הארון הנוכחי
                if (this.currentRack) {
                    await this.showRackDetails(this.currentRack.id);
                }
            } else {
                if (errorEl) {
                    errorEl.textContent = data.error || 'שגיאה בביצוע הפעולה';
                    errorEl.style.display = 'block';
                }
            }
        } catch (error) {
            console.error('Error in cross-site action:', error);
            if (errorEl) {
                errorEl.textContent = `שגיאה: ${error.message}`;
                errorEl.style.display = 'block';
            }
        } finally {
            if (submitBtn && document.body.contains(submitBtn)) {
                submitBtn.disabled = false;
                const isMoveFinal = 
                    document.getElementById('actionMove')?.checked ?? true;
                submitBtn.innerHTML = isMoveFinal
                    ? '<i class="fas fa-arrow-right"></i> העבר'
                    : '<i class="fas fa-copy"></i> העתק';
            }
        }
    }

    /**
     * פתיחת מודל העתקת ארון שלם
     * ניתן להפעיל מתפריט הארון (כפתור בכותרת)
     */
    showCopyRackModal(sourceRackId) {
        document.getElementById('copyRackModal')?.remove();

        const sourceDC   = this.currentDataCenter;
        const sourceDisplayName = this.getRackName(sourceRackId);
        const uSize             = this.getRackUSize(sourceRackId);
        const displayTitle      = (sourceDisplayName &&
                                sourceDisplayName !== sourceRackId)
            ? `${sourceDisplayName} · ${uSize}U`
            : sourceRackId;

        const sourceName  = this._getDCDisplayName(sourceDC);
        const rackData    = this.racksData[sourceDC]?.[sourceRackId] || [];
        const equipCount  = rackData.length;
        const layouts     = this._layoutRooms || {};

        const modal = document.createElement('div');
        modal.id    = 'copyRackModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '99999';
        modal.innerHTML = `
            <div class="modal-content"
                style="max-width:560px; width:95%; direction:rtl;">

                <div class="modal-header"
                    style="background:linear-gradient(135deg,#f59e0b,#d97706);
                            color:white; border-radius:8px 8px 0 0;">
                    <h3 style="color:white; margin:0;">
                        <i class="fas fa-clone"></i>
                        העתקת ציודי הארון: ${this._escapeHtml(displayTitle)}
                    </h3>
                    <button class="modal-close"
                            style="color:white; filter:brightness(2);"
                            onclick="document.getElementById('copyRackModal').remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="modal-body" style="padding:20px;">
                    <!-- פרטי מקור -->
                    <div style="background:#fffbeb; border:1px solid #fcd34d;
                                border-radius:8px; padding:12px 16px;
                                margin-bottom:18px;">
                        <div style="font-weight:700; color:#92400e; margin-bottom:4px;">
                            <i class="fas fa-server"></i> ארון מקור
                        </div>
                        <div style="color:#78350f; font-size:0.9rem;">
                            <strong>${this._escapeHtml(displayTitle)}</strong>
                            | אתר: <strong>${sourceName}</strong>
                            | ${equipCount} ציודים
                        </div>
                        <div style="color:#92400e; font-size:0.82rem; margin-top:6px;
                                    padding:6px; background:#fef3c7; border-radius:4px;">
                            <i class="fas fa-info-circle"></i>
                            כל הציודים יועתקו לאותם מיקומי U בארון היעד.
                            הארון המקורי <strong>לא ישתנה</strong>.
                        </div>
                    </div>

                    <!-- *** שלב 1: בחירת אתר יעד *** -->
                    <div class="form-group" style="margin-bottom:14px;">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            <i class="fas fa-building" style="color:#d97706;"></i>
                            שלב 1 - בחר אתר יעד:
                        </label>
                        <select id="copyRackTargetDC"
                                style="width:100%; padding:9px;
                                    border:1px solid #ced4da; border-radius:4px;
                                    font-size:0.9rem;">
                            ${this._buildSiteOptions()}
                        </select>
                    </div>

                    <!-- *** שלב 2: בחירת ארון יעד *** -->
                    <div class="form-group" style="margin-bottom:16px;">
                        <label style="font-weight:600; display:block; margin-bottom:6px;">
                            <i class="fas fa-server" style="color:#d97706;"></i>
                            שלב 2 - בחר ארון יעד:
                        </label>
                        <select id="copyRackTargetSelect"
                                style="width:100%; padding:9px;
                                    border:1px solid #ced4da; border-radius:4px;
                                    font-size:0.9rem;">
                            <option value="">-- בחר ארון --</option>
                        </select>
                    </div>

                    <!-- אזהרת דריסה -->
                    <div id="copyRackOverwriteWarning" style="display:none;
                        background:#fff5f5; border:2px solid #fca5a5;
                        border-radius:8px; padding:14px; margin-bottom:14px;">
                        <div style="font-weight:700; color:#dc2626; margin-bottom:8px;">
                            <i class="fas fa-exclamation-triangle"></i>
                            הארון הנבחר כבר מכיל ציוד!
                        </div>
                        <div style="color:#7f1d1d; font-size:0.88rem;
                                    margin-bottom:10px;">
                            <span id="copyRackExistingCount"></span>
                            ציודים קיימים יימחקו ויוחלפו.
                        </div>
                        <label style="display:flex; align-items:center;
                                    gap:8px; cursor:pointer;">
                            <input type="checkbox" id="copyRackOverwriteConfirm"
                                style="width:16px; height:16px;
                                    accent-color:#dc2626;">
                            <span style="color:#dc2626; font-weight:600;">
                                אני מאשר/ת דריסה של הציוד הקיים
                            </span>
                        </label>
                    </div>

                    <div id="copyRackError" style="display:none; color:#dc2626;
                        background:#fff5f5; border:1px solid #fca5a5;
                        border-radius:6px; padding:10px; font-size:0.88rem;">
                    </div>
                </div>

                <div class="modal-footer">
                    <button class="btn-cancel"
                            onclick="document.getElementById('copyRackModal').remove()">
                        <i class="fas fa-times"></i> ביטול
                    </button>
                    <button class="btn-primary" id="copyRackSubmitBtn"
                            style="background:#d97706; border-color:#d97706;"
                            onclick="dataCenterManager._executeCopyRack(
                                '${this._escapeHtml(sourceRackId, true)}',
                                '${sourceDC}'
                            )">
                        <i class="fas fa-clone"></i> העתק ארון
                    </button>
                </div>
            </div>`;

        document.body.appendChild(modal);
        modal.style.display = 'flex';

        // ── מאזין: כשמשנים אתר - טען ארונות ──
        document.getElementById('copyRackTargetDC')
            ?.addEventListener('change', async (e) => {
                const targetDC = e.target.value;
                const rackSelect = document.getElementById('copyRackTargetSelect');
                if (!rackSelect) return;

                rackSelect.innerHTML =
                    '<option value="">טוען ארונות...</option>';

                if (!targetDC) {
                    rackSelect.innerHTML =
                        '<option value="">-- בחר ארון --</option>';
                    return;
                }

                // טען ארונות אם צריך
                if (!this.racksData[targetDC] ||
                    Object.keys(this.racksData[targetDC]).length === 0) {
                    try {
                        await this.loadRacksData(targetDC);
                    } catch (err) {
                        console.warn(`Could not load ${targetDC}:`, err);
                        rackSelect.innerHTML =
                            '<option value="">שגיאה בטעינת ארונות</option>';
                        return;
                    }
                }

                const racks = this.racksData[targetDC] || {};
                const rackIds = Object.keys(racks).sort((a, b) => {
                    const nameA = this.getRackName(a) || a;
                    const nameB = this.getRackName(b) || b;
                    return nameA.localeCompare(nameB, 'he', {
                        numeric: true, sensitivity: 'base'
                    });
                });

                if (rackIds.length === 0) {
                    rackSelect.innerHTML =
                        '<option value="">אין ארונות זמינים</option>';
                    return;
                }

                rackSelect.innerHTML =
                    '<option value="">-- בחר ארון --</option>';

                rackIds.forEach(id => {
                    // אל תציג את ארון המקור אם אותו אתר
                    if (id === sourceRackId && targetDC === sourceDC) return;

                    const displayName = this.getRackName(id);
                    const uSz         = this.getRackUSize(id);
                    const count       = (racks[id] || []).length;
                    const label = (displayName && displayName !== id)
                        ? `${displayName} · ${uSz}U`
                        : id;
                    const countLabel = count > 0
                        ? ` (${count} ציודים)` : ' (ריק)';

                    const opt = document.createElement('option');
                    opt.value       = id;
                    opt.textContent = label + countLabel;
                    rackSelect.appendChild(opt);
                });
            });

        // ── מאזין: כשמשנים ארון - בדוק דריסה ──
        document.getElementById('copyRackTargetSelect')
            ?.addEventListener('change', (e) => {
                const targetDCEl =
                    document.getElementById('copyRackTargetDC');
                const targetDC   = targetDCEl?.value || sourceDC;
                this._onCopyRackTargetChangeByDC(e.target.value, targetDC);
            });

        // ── טריגר ראשוני: טען ארונות של האתר הנוכחי ──
        const dcSelect = document.getElementById('copyRackTargetDC');
        if (dcSelect) {
            dcSelect.dispatchEvent(new Event('change'));
        }
    }

    _onCopyRackTargetChangeByDC(rackId, targetDC) {
        const warningEl = document.getElementById('copyRackOverwriteWarning');
        const countEl   = document.getElementById('copyRackExistingCount');
        const confirmEl = document.getElementById('copyRackOverwriteConfirm');

        if (!rackId || !warningEl) return;

        const existingCount =
            (this.racksData[targetDC]?.[rackId] || []).length;

        if (existingCount > 0) {
            if (countEl) countEl.textContent = existingCount;
            warningEl.style.display = 'block';
            if (confirmEl) confirmEl.checked = false;
        } else {
            warningEl.style.display = 'none';
        }
    }

    /**
     * עדכון אזהרת דריסה כשמשנים ארון יעד
     */
    _onCopyRackTargetChange(value) {
        const warningEl = document.getElementById('copyRackOverwriteWarning');
        const countEl   = document.getElementById('copyRackExistingCount');
        const confirmEl = document.getElementById('copyRackOverwriteConfirm');

        if (!value || !warningEl) return;

        // ── פיצול נכון של הערך ──
        let targetDC, targetRackId;

        if (value.startsWith('layout:')) {
            const withoutPrefix = value.slice('layout:'.length);
            const colonIdx      = withoutPrefix.indexOf(':');
            if (colonIdx < 0) return;
            targetDC     = `layout:${withoutPrefix.substring(0, colonIdx)}`;
            targetRackId = withoutPrefix.substring(colonIdx + 1);
        } else {
            const colonIdx = value.indexOf(':');
            if (colonIdx < 0) return;
            targetDC     = value.substring(0, colonIdx);
            targetRackId = value.substring(colonIdx + 1);
        }

        const existingCount =
            (this.racksData[targetDC]?.[targetRackId] || []).length;

        if (existingCount > 0) {
            if (countEl) countEl.textContent = existingCount;
            warningEl.style.display = 'block';
            if (confirmEl) confirmEl.checked = false;
        } else {
            warningEl.style.display = 'none';
        }
    }

    /**
     * ביצוע העתקת ארון שלם
     */
    async _executeCopyRack(sourceRackId, sourceDataCenterType) {
        // *** תיקון: DC נלקח מ-copyRackTargetDC ***
        const targetDCEl   =
            document.getElementById('copyRackTargetDC');
        const targetDC     = targetDCEl?.value || sourceDataCenterType;
        const targetRackId =
            document.getElementById('copyRackTargetSelect')?.value;

        const errorEl   = document.getElementById('copyRackError');
        const submitBtn = document.getElementById('copyRackSubmitBtn');

        if (!targetDC) {
            if (errorEl) {
                errorEl.textContent = 'יש לבחור אתר יעד';
                errorEl.style.display = 'block';
            }
            return;
        }

        if (!targetRackId) {
            if (errorEl) {
                errorEl.textContent = 'יש לבחור ארון יעד';
                errorEl.style.display = 'block';
            }
            return;
        }

        // ── בדיקת אישור דריסה ──
        const existingCount =
            (this.racksData[targetDC]?.[targetRackId] || []).length;

        if (existingCount > 0) {
            const confirmed =
                document.getElementById(
                    'copyRackOverwriteConfirm')?.checked;
            if (!confirmed) {
                if (errorEl) {
                    errorEl.textContent =
                        'יש לאשר דריסת הציוד הקיים לפני ביצוע ההעתקה';
                    errorEl.style.display = 'block';
                }
                return;
            }
        }

        if (errorEl) errorEl.style.display = 'none';

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML =
                '<i class="fas fa-spinner fa-spin"></i> מעתיק...';
        }

        try {
            const response = await fetch('/DataCenter/CopyRack', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sourceRackId,
                    sourceDataCenterType,
                    targetRackId,
                    targetDataCenterType: targetDC,
                    overwriteTarget: existingCount > 0
                })
            });

            const data = await response.json();

            if (data.success) {
                document.getElementById('copyRackModal')?.remove();
                this._notify(data.message, 'success');

                // ── עדכון קאש מקומי ──
                const sourceData =
                    this.racksData[sourceDataCenterType]
                        ?.[sourceRackId] || [];

                if (!this.racksData[targetDC])
                    this.racksData[targetDC] = {};

                this.racksData[targetDC][targetRackId] =
                    sourceData.map(item => ({
                        startPosition:
                            item.startPosition ||
                            item.StartPosition || 0,
                        size_units:
                            item.size_units ||
                            item.SizeUnits || 1,
                        equipment:
                            item.equipment ||
                            item.Equipment || '',
                        type:
                            item.type ||
                            item.Type || 'other'
                    }));

                if (this.currentRack) {
                    await this.showRackDetails(
                        this.currentRack.id);
                }

            } else {
                if (errorEl) {
                    errorEl.textContent =
                        data.error || 'שגיאה בהעתקת הארון';
                    errorEl.style.display = 'block';
                }
            }
        } catch (error) {
            console.error('Error copying rack:', error);
            if (errorEl) {
                errorEl.textContent = `שגיאה: ${error.message}`;
                errorEl.style.display = 'block';
            }
        } finally {
            if (submitBtn && document.body.contains(submitBtn)) {
                submitBtn.disabled = false;
                submitBtn.innerHTML =
                    '<i class="fas fa-clone"></i> העתק ארון';
            }
        }
    }

    /**
     * קבלת שם תצוגה של אתר לפי קוד
     * @param {string} dcType - קוד האתר (PT, RG, layout:roomId)
     * @returns {string} - שם תצוגה
     */
    _getDCDisplayName(dcType) {
        if (!dcType) return '';
        if (dcType === 'PT') return 'פתח תקווה';
        if (dcType === 'RG') return 'רמת גן';

        if (dcType.startsWith('layout:')) {
            const roomId   = dcType.slice('layout:'.length);
            const roomData = this._layoutRooms?.[roomId]
                || (this.layoutRooms || []).find(r => r.id === roomId);
            return roomData?.siteName
                || (this.currentDataCenter === dcType ? this._layoutSiteName : '')
                || roomId;
        }

        return dcType;
    }

    /**
     * עריכת פריט ציוד
     * @param {number} position - מיקום הציוד
     * @param {string} equipment - שם הציוד
     * @param {number} sizeUnits - גודל הציוד
     */
    editEquipmentItem(position, equipment, sizeUnits) {
        // וודא שהערכים תקינים
        position = parseInt(position) || 0;
        sizeUnits = parseInt(sizeUnits) || 1;
        equipment = equipment || '';

        this.showEquipmentEditModal('edit', {
            startPosition: position,
            equipment: equipment,
            size_units: sizeUnits
        });
    }

    /**
    * בדיקה אם יחידות ה-U פנויות לציוד
    * @param {string} rackId - מזהה הארון
    * @param {number} startPosition - מיקום התחלתי
    * @param {number} sizeUnits - גודל הציוד ביחידות
    * @param {number} originalPosition - מיקום מקורי (לעדכון ציוד קיים)
    * @param {number} originalSize - גודל מקורי (לעדכון ציוד קיים)
    * @returns {boolean} - האם היחידות פנויות
    */
    checkUnitAvailability(rackId, startPosition, sizeUnits, originalPosition = null, originalSize = null) {
        // בדיקה שיש נתונים לחדר השרתים הנוכחי
        if (!this.currentDataCenter || !this.racksData[this.currentDataCenter] || !this.racksData[this.currentDataCenter][rackId]) {
            return false;
        }

        // קבלת נתוני הארון
        const rackData = this.racksData[this.currentDataCenter][rackId];

        // חישוב טווח היחידות הנדרש (startPosition = תחתון, endPosition = עליון)
        const endPosition = startPosition + sizeUnits - 1;

        for (const item of rackData) {
            if (originalPosition !== null && item.startPosition === originalPosition) {
                continue;
            }

            // item.startPosition = תחתון, itemEndPosition = עליון
            const itemEndPosition = item.startPosition + (item.size_units || 1) - 1;

            // בדיקת חפיפה: שני טווחים חופפים אם אחד מתחיל לפני שהשני מסתיים
            if (startPosition <= itemEndPosition && endPosition >= item.startPosition) {
                return false;
            }
        }

        return true; // אין חפיפה, היחידות פנויות
    }

    /**
     * שליחת טופס הוספת/עריכת ציוד
     */
    async submitEquipmentEdit() {
        const form = document.getElementById('equipmentEditForm');
        const startPositionInput =
            document.getElementById('equipmentStartPosition');

        if (!form.checkValidity()) {
            form.reportValidity();
            return;
        }

        await this.checkPositionAvailability();

        if (startPositionInput.validity.customError) {
            startPositionInput.reportValidity();
            return;
        }

        const rackId = document.getElementById('equipmentRackId').value;
        const dataCenterType =
            document.getElementById('equipmentDataCenterTypeInternal').value;
        const startPosition = parseInt(
            document.getElementById('equipmentStartPosition').value);
        const sizeUnits = parseInt(
            document.getElementById('equipmentSizeUnits').value);
        const equipment = document.getElementById('equipmentName').value;

        const originalStartPositionVal =
            document.getElementById('originalStartPosition').value;
        const isEdit = originalStartPositionVal !== '';

        // *** הוסר: newRackIdSelect - תמיד באותו ארון/אתר ***
        const newRackId  = rackId;
        const newDCType  = dataCenterType;

        try {
            let checkUrl =
                `/DataCenter/CheckUPositionsAvailability` +
                `?rackId=${encodeURIComponent(newRackId)}` +
                `&dataCenterType=${dataCenterType}` +
                `&startPosition=${startPosition}` +
                `&sizeUnits=${sizeUnits}`;

            if (isEdit) {
                const originalEquipment =
                    document.getElementById('originalEquipment').value;
                checkUrl +=
                    `&originalStartPosition=${originalStartPositionVal}` +
                    `&originalEquipment=${encodeURIComponent(originalEquipment)}`;
            }

            const checkResponse = await fetch(checkUrl);
            const checkData = await checkResponse.json();

            if (!checkResponse.ok) {
                this._notify(checkData.error || 'שגיאה בבדיקת מיקום', 'error');
                return;
            }

            if (!checkData.isAvailable) {
                const topPos = startPosition + sizeUnits - 1;
                const msg = checkData.error
                    || (checkData.reason === 'overflow'
                        ? `הציוד חורג מגודל הארון (${this.getRackUSize(newRackId)}U): מיקום U${startPosition}–U${topPos}`
                        : `שגיאה: מיקום U${startPosition}–U${topPos} ` +
                          `בארון ${this.getRackName(newRackId)} תפוס`);
                this._notify(msg, 'error');
                return;
            }

            this.closeEquipmentEditModal();

            if (isEdit) {
                const originalEquipment =
                    document.getElementById('originalEquipment').value;
                await this.editEquipment({
                    rackId,
                    dataCenterType,
                    originalStartPosition: parseInt(originalStartPositionVal),
                    originalEquipment,
                    newRackId,
                    newDataCenterType: newDCType,
                    newStartPosition: startPosition,
                    newSizeUnits: sizeUnits,
                    newEquipment: equipment
                });
            } else {
                await this.addEquipment(
                    rackId, dataCenterType,
                    startPosition, sizeUnits, equipment);
            }

        } catch (error) {
            console.error('Error submitting equipment edit:', error);
            this._notify(`שגיאה בשמירת הציוד: ${error.message}`, 'error');
        }
    }

    /**
     * אישור הסרת ציוד
     * @param {number} position - מיקום הציוד
     * @param {string} equipment - שם הציוד
     */
    confirmRemoveEquipment(position, equipment) {
        this._showScrapConfirmDialog(position, equipment);
    }

    /**
    * הוספת כפתור להוספת ציוד חדש
    */
    addEquipmentAddButton() {
        if (document.getElementById('addEquipmentBtn')) return;
        const buttonsContainer =
            document.getElementById('headerButtonsContainer');
        if (!buttonsContainer) return;

        const addButton = document.createElement('button');
        addButton.id = 'addEquipmentBtn';
        addButton.className = 'add-equipment-btn';
        addButton.innerHTML =
            '<i class="fas fa-plus"></i> הוסף ציוד חדש';
        addButton.onclick = () => this.showEquipmentEditModal('add');
        buttonsContainer.insertAdjacentElement('beforeend', addButton);

        // *** הוסף: כפתור העלאת אקסל ***
        this.addRackExcelUploadButton(); 

        buttonsContainer.style.display = 'flex';
        buttonsContainer.style.flexDirection = 'column';
        buttonsContainer.style.alignItems = 'center';
        buttonsContainer.style.gap = '10px';
    }

    /**
     * הוספת כפתור "העתק ארון" לכותרת מודל הארון
     * נקרא מתוך showRackDetails אחרי addEquipmentAddButton
     */
    addCopyRackButton() {
        if (document.getElementById('copyRackBtn')) return;

        const buttonsContainer = 
            document.getElementById('headerButtonsContainer');
        if (!buttonsContainer) return;

        const rackId = this.currentRack?.id;
        if (!rackId) return;

        // ── כפתור העתק ארון (קיים) ──
        const copyBtn = document.createElement('button');
        copyBtn.id        = 'copyRackBtn';
        copyBtn.className = 'add-equipment-btn';
        copyBtn.style.cssText = `
            background: linear-gradient(135deg, rgb(22 173 110), rgb(40 153 49));
            border-color: #d97706;
            color: white;
        `;
        copyBtn.innerHTML = '<i class="fas fa-clone"></i> העתק ציודי ארון';
        copyBtn.onclick   = () => this.showCopyRackModal(rackId);

        buttonsContainer.insertAdjacentElement('beforeend', copyBtn);

        // ── כפתור החלף ארון (חדש) ──
        const swapBtn = document.createElement('button');
        swapBtn.id        = 'swapRackBtn';
        swapBtn.className = 'add-equipment-btn';
        swapBtn.style.cssText = `
            background: linear-gradient(135deg, #957108, #ffc107);
            border-color: #6366f1;
            color: white;
        `;
        swapBtn.innerHTML = '<i class="fas fa-exchange-alt"></i> החלף בין ארונות';
        swapBtn.onclick   = () => this.showSwapRackModal(rackId);

        buttonsContainer.insertAdjacentElement('beforeend', swapBtn);
    }

    /**
     * צילום מסך של הארון והדפסתו
     */
    captureAndPrintRack(rackContainer) {
        // הודעה למשתמש
        this._notify('מכין צילום מסך...', 'info');

        // צילום מסך של הארון
        html2canvas(rackContainer, {
            backgroundColor: '#ffffff',
            scale: 1.5, // איכות טובה אך לא גבוהה מדי
            logging: false,
            useCORS: true
        }).then(canvas => {
            // המרת הקנבס לתמונה
            const imgData = canvas.toDataURL('image/png');

            // יצירת תוכן HTML להדפסה
            let printContent = `
        <!DOCTYPE html>
        <html dir="rtl" lang="he">
        <head>
            <meta charset="UTF-8">
            <title>ארון ${this.getRackLocationLabel(this.currentRack.id).rackName}</title>
            <style>
                @page {
                    size: A4 portrait;
                    margin: 0.5cm;
                }
                body {
                    font-family: Arial, sans-serif;
                    direction: rtl;
                    padding: 0;
                    margin: 0;
                    background-color: white;
                    color: black;
                }
                h1 {
                    text-align: center;
                    margin: 5px 0;
                    font-size: 16px;
                }
                .rack-image-container {
                    text-align: center;
                    margin: 10px auto;
                    max-width: 100%;
                    height: calc(100vh - 80px); /* גובה מקסימלי שיתאים לדף אחד */
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                }
                .rack-image {
                    max-width: 100%;
                    max-height: 100%; /* הגבלת גובה התמונה */
                    object-fit: contain; /* שמירה על יחס גובה-רוחב */
                }
                .print-footer {
                    margin-top: 5px;
                    text-align: center;
                    font-size: 10px;
                    color: #666;
                    padding-top: 5px;
                }
            </style>
        </head>
        <body>
            <h1>ארון ${this.getRackLocationLabel(this.currentRack.id).rackName} - באתר ${this.getRackLocationLabel(this.currentRack.id).siteName}${this.getRackLocationLabel(this.currentRack.id).rowLabel ? ' · ' + this.getRackLocationLabel(this.currentRack.id).rowLabel : ''}</h1>
            <div style="text-align:center;font-size:12px;color:#444;margin-bottom:6px;">
                מזהה ארון: ${this.currentRack.id}
            </div>
            
            <div class="rack-image-container">
                <img src="${imgData}" alt="ארון ${this.getRackLocationLabel(this.currentRack.id).rackName}" class="rack-image">
            </div>
            
            <div class="print-footer">
                הופק ממערכת NOC Portal | ${new Date().toLocaleDateString('he-IL')} | סה"כ: ${this.currentRack.data.length} פריטים
            </div>
            
            <script>
                // הפעל הדפסה אוטומטית כשהדף נטען
                window.onload = function() {
                    // וודא שהתמונה נטענה לפני הדפסה
                    const img = document.querySelector('.rack-image');
                    if (img.complete) {
                        window.print();
                    } else {
                        img.onload = function() {
                            window.print();
                        };
                    }
                };
            </script>
        </body>
        </html>`;

            // יצירת iframe נסתר
            const iframe = document.createElement('iframe');
            iframe.style.position = 'fixed';
            iframe.style.right = '0';
            iframe.style.bottom = '0';
            iframe.style.width = '0';
            iframe.style.height = '0';
            iframe.style.border = 'none';
            document.body.appendChild(iframe);

            // כתיבת התוכן ל-iframe
            const iframeDoc = iframe.contentWindow.document;
            iframeDoc.open();
            iframeDoc.write(printContent);
            iframeDoc.close();

            // הודעה למשתמש
            this._notify('מכין להדפסה...', 'info');

            // הסרת ה-iframe אחרי זמן קצר
            setTimeout(() => {
                document.body.removeChild(iframe);
            }, 2000);
        }).catch(error => {
            console.error('Error capturing rack screenshot:', error);
            this._notify('שגיאה בצילום מסך של הארון', 'error');
        });
    }

    /**
    * טעינת נתוני ארונות מהשרת
    * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
    * @param {boolean} forceRefresh - האם לאלץ טעינה מחדש מהמקור
    */
    async loadRacksData(dataCenterType, forceRefresh = false) {
        // סימון שהחדר בתהליך טעינה
        this.dataLoadingStatus[dataCenterType] = false;

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => {
                controller.abort();
                console.warn(`Request for ${dataCenterType} data timed out after 2 minutes`);
            }, 120 * 1000);

            // הוספת פרמטר לאילוץ טעינה מחדש
            const url = forceRefresh ?
                `/DataCenter/GetRacksData?dataCenterType=${dataCenterType}&forceRefresh=true` :
                `/DataCenter/GetRacksData?dataCenterType=${dataCenterType}`;

            // קריאה לשרת לקבלת נתוני הארונות
            const response = await fetch(url, {
                signal: controller.signal,
                headers: {
                    'Cache-Control': 'no-cache',
                    'Pragma': 'no-cache'
                }
            });

            clearTimeout(timeoutId);

            // קריאת תוכן התשובה
            const responseText = await response.text();

            if (!response.ok) {
                let errorMessage = `HTTP error! status: ${response.status}`;
                try {
                    const errorData = JSON.parse(responseText);
                    if (errorData.error) {
                        errorMessage = errorData.error;
                    }
                } catch (e) {
                    errorMessage += ` - ${responseText}`;
                }
                throw new Error(errorMessage);
            }

            // ניסיון לפרסר את התשובה כ-JSON
            let data;
            try {
                data = JSON.parse(responseText);
            } catch (e) {
                throw new Error('תשובה לא תקינה מהשרת');
            }

            if (data.success) {
                // וידוא שהנתונים בפורמט הנכון
                if (typeof data.racksData === 'object' && data.racksData !== null) {
                    this.racksData[dataCenterType] =
                        this.normalizeRacksMap(data.racksData);
                    // סימון שהחדר נטען בהצלחה
                    this.dataLoadingStatus[dataCenterType] = true;
                    return true;
                } else {
                    throw new Error('פורמט נתונים לא תקין התקבל מהשרת');
                }
            } else {
                throw new Error(data.error || 'שגיאה בטעינת נתונים');
            }
        } catch (error) {
            console.error(`Error fetching ${dataCenterType} racks data:`, error);
            // סימון שהטעינה נכשלה
            this.dataLoadingStatus[dataCenterType] = false;

            throw error;
        }
    }

    /**
    * קבלת מטריקות של ארון
    * @param {string} rackId - מזהה הארון
    * @param {string} side - צד הארון (L או R)
    * @param {number} minutes - טווח זמן בדקות
    * @returns {Promise<Object>} - מטריקות הארון
    */
    async getRackMetrics(rackId, side = "L", minutes = 60) {
        try {
            const response = await fetch(`/DataCenter/GetRackMetrics?rackId=${encodeURIComponent(rackId)}&side=${side}&minutes=${minutes}`);

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            return await response.json();
        } catch (error) {
            console.error('Error fetching rack metrics:', error);
            throw error;
        }
    }

    /**
     * קבלת מטריקות נוכחיות של ארון
     * @param {string} rackId - מזהה הארון
     * @param {string} side - צד הארון (L או R)
     * @returns {Promise<Object>} - מטריקות נוכחיות של הארון
     */
    async getCurrentRackMetrics(rackId, side = "L") {
        try {
            const response = await fetch(`/DataCenter/GetCurrentRackMetrics?rackId=${encodeURIComponent(rackId)}&side=${side}`);

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            return await response.json();
        } catch (error) {
            console.error('Error fetching current rack metrics:', error);
            throw error;
        }
    }

    /**
     * הצגת מטריקות של ארון
     * @param {string} rackId - מזהה הארון
     */
    async showRackMetrics(rackId) {
        try {
            // הצגת מצב טעינה
            this._notify('טוען צריכת חשמל וטמפרטורה...', 'info');

            // קבלת מטריקות נוכחיות
            const metricsL = await this.getCurrentRackMetrics(rackId, "L");
            const metricsR = await this.getCurrentRackMetrics(rackId, "R");

            // בדיקה אם יש מטריקות זמינות
            if ((!metricsL.success || (!metricsL.currentPower && !metricsL.currentTemperature)) &&
                (!metricsR.success || (!metricsR.currentPower && !metricsR.currentTemperature))) {
                this._notify('אין נתוני מטריקות זמינים לארון זה', 'info');
                return;
            }

            // יצירת תוכן המודל
            let modalContent = `
            <div class="rack-metrics-container">
                <h3>צריכת חשמל וטמפרטורה ${rackId}</h3>
                
                <div class="metrics-panels">
                    <div class="metrics-panel">
                        <h4>צד שמאל (L)</h4>
                        ${this.generateMetricsHTML(metricsL)}
                    </div>
                    
                    <div class="metrics-panel">
                        <h4>צד ימין (R)</h4>
                        ${this.generateMetricsHTML(metricsR)}
                    </div>
                </div>
                
                <div class="metrics-actions">
                    <button class="btn-primary" onclick="dataCenterManager.showDetailedMetrics('${rackId}')">
                        <i class="fas fa-chart-line"></i> הצג גרף מפורט
                    </button>
                </div>
            </div>
        `;

            // הצגת המודל
            this.showCustomModal('צריכת חשמל וטמפרטורה', modalContent);
        } catch (error) {
            console.error('Error showing rack metrics:', error);
            this._notify(`שגיאה בטעינת צריכת חשמל וטמפרטורה: ${error.message}`, 'error');
        }
    }

    /**
    * יצירת HTML למטריקות עם ספים
    * @param {Object} metrics - נתוני המטריקות
    * @returns {string} - קוד HTML
    */
    generateMetricsHTML(metrics) {
        if (!metrics.success || (!metrics.currentPower && !metrics.currentTemperature)) {
            return `<div class="no-data-message">אין נתונים זמינים</div>`;
        }

        const tempThreshold = this.getTemperatureThreshold(metrics.currentTemperature);
        const powerThreshold = this.getPowerThreshold(metrics.currentPower);

        const tempDisplay = metrics.currentTemperature
            ? metrics.currentTemperature.toFixed(1)
            : 'N/A';
        const powerDisplay = metrics.currentPower
            ? metrics.currentPower.toFixed(2)
            : 'N/A';

        return `
        <div class="metrics-data" style="
            border: 2px solid ${tempThreshold.borderColor}; 
            border-radius: 8px; 
            padding: 10px;
            display: flex;          
            flex-direction: column;    
            justify-content: center;
            align-items: center;    
            gap: 12px;              
        ">
            <!-- 🌡 טמפרטורה - למעלה -->
            <div class="metric-item" style="
                display: flex;
                flex-direction: row;
                align-items: center;
                gap: 6px;
                flex: 1;
            ">
                <div class="metric-icon" style="color: ${tempThreshold.color};">
                    <i class="fas fa-temperature-high"></i>
                </div>
                <div>
                    <div class="metric-value" style="color: ${tempThreshold.color};">
                        ${tempDisplay} °C
                    </div>
                    <div class="metric-label">טמפרטורה</div>
                </div>
            </div>

            <!-- ⚡ חשמל - למטה -->
            <div class="metric-item" style="
                display: flex;
                flex-direction: row;
                align-items: center;
                gap: 6px;
                flex: 1;
            ">
                <div class="metric-icon" style="color: ${powerThreshold.color};">
                    <i class="fas fa-bolt"></i>
                </div>
                <div>
                    <div class="metric-value" style="color: ${powerThreshold.color};">
                        ${powerDisplay} W
                    </div>
                    <div class="metric-label">צריכת חשמל</div>
                </div>
            </div>
        </div>
    `;
    }

    /**
    * קבלת סף טמפרטורה
    * @param {number} temperature - טמפרטורה בצלזיוס
    * @returns {Object} - { level: 'critical'|'warning'|'normal', color: string, label: string }
    */
    getTemperatureThreshold(temperature) {
        if (temperature === null || temperature === undefined) {
            return { level: 'unknown', color: '#6c757d', label: 'לא ידוע', borderColor: '#6c757d' };
        }
        if (temperature >= 29) {
            return { level: 'critical', color: '#dc3545', label: 'קריטי', borderColor: '#dc3545' };
        } else if (temperature >= 27) {
            return { level: 'warning', color: '#fd7e14', label: 'אזהרה', borderColor: '#fd7e14' };
        } else {
            return { level: 'normal', color: '#0d6efd', label: 'רגיל', borderColor: '#6c8ebf' };
        }
    }

    /**
    * קבלת סף הספק
    * @param {number} power - הספק בוואט
    * @returns {Object} - { level: string, color: string, label: string }
    */
    getPowerThreshold(power) {
        if (power === null || power === undefined) {
            return { level: 'unknown', color: '#6c757d', label: 'לא ידוע' };
        }

        // הערכים מהשרת הם בוואט - השוואה ישירה בוואט (ללא המרה)
        if (power >= 1000) {
            return { level: 'critical', color: '#dc3545', label: 'קריטי' };
        } else if (power >= 500) {
            return { level: 'warning', color: '#fd7e14', label: 'אזהרה' };
        } else if (power >= 100) {
            return { level: 'caution', color: '#ffc107', label: 'זהירות' };
        } else {
            return { level: 'normal', color: '#343a40', label: 'רגיל' };
        }
    }

    /**
     * הצגת מטריקות צריכת חשמל וטמפרטורה עם גרף
     * @param {string} rackId - מזהה הארון
     */
    async showDetailedMetrics(rackId) {
        try {
            // Show loading state
            if (typeof NotificationManager !== 'undefined') {
                this._notify('טוען נתונים מפורטים...', 'info');
            }
            // Get detailed metrics (24 hours)
            const metricsL = await this.getRackMetrics(rackId, "L", 1440); // 24 שעות
            const metricsR = await this.getRackMetrics(rackId, "R", 1440); // 24 שעות

            // בדיקה אם יש מטריקות זמינות
            if ((!metricsL.success || (metricsL.powerData.length === 0 && metricsL.temperatureData.length === 0)) &&
                (!metricsR.success || (metricsR.powerData.length === 0 && metricsR.temperatureData.length === 0))) {
                this._notify('אין נתוני מטריקות היסטוריים זמינים לארון זה', 'info');
                return;
            }


            // Create unique IDs for charts
            const powerChartIdL = `power-chart-L-${Date.now()}`;
            const tempChartIdL = `temp-chart-L-${Date.now()}`;
            const powerChartIdR = `power-chart-R-${Date.now()}`;
            const tempChartIdR = `temp-chart-R-${Date.now()}`;

            // Create modal content with side-by-side layout and time range selector
            let modalContent = `
                <div class="detailed-metrics-container">
                    <h3>נתוני צריכת חשמל וטמפרטורה - ארון ${rackId}</h3>
                    
                    <div class="time-range-selector">
                        <label>טווח זמן להצגה:</label>
                        <select id="timeRangeSelector" onchange="dataCenterManager.updateChartsTimeRange()">
                            <option value="60">שעה אחרונה</option>
                            <option value="720">12 שעות אחרונות</option>
                            <option value="1440">24 שעות אחרונות</option>
                        </select>
                    </div>
                    
                    <div class="metrics-side-by-side">                
                        <div class="metrics-side right-side">
                            <h4>צד ימין (R)</h4>

                            <!-- טמפרטורה למעלה -->
                            <div class="chart-section">
                                <h5>טמפרטורה</h5>
                                <div class="chart-container">
                                    <canvas id="${tempChartIdR}"></canvas>
                                </div>
                            </div>

                            <!-- חשמל למטה -->
                            <div class="chart-section">
                                <h5>צריכת חשמל</h5>
                                <div class="chart-container">
                                    <canvas id="${powerChartIdR}"></canvas>
                                </div>
                            </div>
                        </div>

                        <div class="metrics-side left-side">
                            <h4>צד שמאל (L)</h4>

                            <!-- טמפרטורה למעלה -->
                            <div class="chart-section">
                                <h5>טמפרטורה</h5>
                                <div class="chart-container">
                                    <canvas id="${tempChartIdL}"></canvas>
                                </div>
                            </div>

                            <!-- חשמל למטה -->
                            <div class="chart-section">
                                <h5>צריכת חשמל</h5>
                                <div class="chart-container">
                                    <canvas id="${powerChartIdL}"></canvas>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            // Show modal with larger size for side-by-side display
            this.showCustomModal('נתוני צריכת חשמל וטמפרטורה', modalContent, 'xl');

            // Load Chart.js if needed
            await this.loadChartJsIfNeeded();

            // שמירת נתוני המטריקות המלאים לשימוש בעת שינוי טווח הזמן
            this.currentMetricsData = {
                rackId,
                L: metricsL,
                R: metricsR
            };

            // Create charts with proper IDs - default to 1 hour view
            // *** תיקון: יצירת גרפים בסדר החדש - טמפ' ראשון, חשמל שני ***
            if (metricsL.success) {
                const filteredTempData = this.filterDataByTimeRange(metricsL.temperatureData, 60);
                const filteredPowerData = this.filterDataByTimeRange(metricsL.powerData, 60);

                // טמפרטורה למעלה
                this.createMetricsChart(tempChartIdL, filteredTempData, 'טמפרטורה (°C)', 'rgb(54, 162, 235)');
                // חשמל למטה
                this.createMetricsChart(powerChartIdL, filteredPowerData, 'צריכת חשמל (W)', 'rgb(255, 99, 132)');
            }

            if (metricsR.success) {
                const filteredTempData = this.filterDataByTimeRange(metricsR.temperatureData, 60);
                const filteredPowerData = this.filterDataByTimeRange(metricsR.powerData, 60);

                // טמפרטורה למעלה
                this.createMetricsChart(tempChartIdR, filteredTempData, 'טמפרטורה (°C)', 'rgb(54, 162, 235)');
                // חשמל למטה
                this.createMetricsChart(powerChartIdR, filteredPowerData, 'צריכת חשמל (W)', 'rgb(255, 99, 132)');
            }
        } catch (error) {
            console.error('Error showing detailed metrics:', error);
            this._notify(`שגיאה בטעינת נתוני צריכת חשמל וטמפרטורה: ${error.message}`, 'error');
        }
    }

    /**
     * טעינת ספריית Chart.js אם לא נטענה
     * @returns {Promise<void>}
     */
    async loadChartJsIfNeeded() {
        // Since the scripts are already included in the HTML, we just need to check if Chart is defined
        if (typeof Chart !== 'undefined') {
            return Promise.resolve(); // Chart.js is already loaded
        }

        // If Chart is not defined, wait a moment for scripts to load
        return new Promise((resolve) => {
            const checkInterval = setInterval(() => {
                if (typeof Chart !== 'undefined') {
                    clearInterval(checkInterval);
                    resolve();
                }
            }, 100);

            // Set a timeout to avoid infinite waiting
            setTimeout(() => {
                clearInterval(checkInterval);
                console.warn('Chart.js not loaded after timeout');
                resolve(); // Resolve anyway to avoid hanging
            }, 5000);
        });
    }

    /**
    * יצירת גרף מטריקות עם קווי threshold
    * @param {string} chartId - מזהה הקנבס
    * @param {Array} data - נתוני הגרף
    * @param {string} label - תווית הגרף
    * @param {string} color - צבע הגרף
    */
    createMetricsChart(chartId, data, label, color) {
        // הגבלת מספר הנקודות המוצגות למקסימום 70
        const MAX_POINTS = 70;
        const sampledData = data.length > MAX_POINTS
            ? (() => {
                const result = [];
                const step = (data.length - 1) / (MAX_POINTS - 1);
                for (let i = 0; i < MAX_POINTS; i++) {
                    result.push(data[Math.round(i * step)]);
                }
                return result;
            })()
            : data;

        const formattedData = sampledData.map(point => ({
            x: point.timestamp * 1000,
            y: point.value
        }));

        const ctx = document.getElementById(chartId)?.getContext('2d');
        if (!ctx) return;

        if (ctx.canvas.chart) {
            ctx.canvas.chart.destroy();
        }

        const isTemperature = label.includes('°C') || label.includes('טמפרטורה');
        const isPower = label.includes('W') || label.includes('חשמל');

        /**
         * פונקציה שמחזירה צבע לפי ערך נקודה
         */
        const getColorByValue = (value) => {
            if (isTemperature) {
                if (value >= 29) return '#dc3545'; // קריטי - אדום
                if (value >= 27) return '#fd7e14'; // אזהרה - כתום
                return '#0d6efd';                   // רגיל - כחול
            }
            if (isPower) {
                if (value >= 1000) return '#dc3545'; // קריטי - אדום
                if (value >= 500) return '#fd7e14'; // אזהרה - כתום
                if (value >= 100) return '#ffc107'; // זהירות - צהוב
                return '#333333'; // רגיל - אפור כהה
            }
            return color; // ברירת מחדל
        };

        // הגדרת annotations (קווי threshold)
        const annotations = {};

        if (isTemperature) {
            annotations.warningLine = {
                type: 'line',
                yMin: 27,
                yMax: 27,
                borderColor: '#fd7e14',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                    content: 'אזהרה 27°C',
                    enabled: true,
                    position: 'end',
                    backgroundColor: '#fd7e14',
                    color: 'white',
                    font: { size: 11 }
                }
            };
            annotations.criticalLine = {
                type: 'line',
                yMin: 29,
                yMax: 29,
                borderColor: '#dc3545',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                    content: 'קריטי 29°C',
                    enabled: true,
                    position: 'end',
                    backgroundColor: '#dc3545',
                    color: 'white',
                    font: { size: 11 }
                }
            };
            annotations.criticalZone = {
                type: 'box',
                yMin: 29,
                backgroundColor: 'rgba(220, 53, 69, 0.08)',
                borderWidth: 0
            };
            annotations.warningZone = {
                type: 'box',
                yMin: 27,
                yMax: 29,
                backgroundColor: 'rgba(253, 126, 20, 0.08)',
                borderWidth: 0
            };
            annotations.normalZone = {
                type: 'box',
                yMax: 27,
                backgroundColor: 'rgba(13, 110, 253, 0.05)',
                borderWidth: 0
            };
        } else if (isPower) {
            annotations.cautionLine = {
                type: 'line',
                yMin: 100,
                yMax: 100,
                borderColor: '#ffc107',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                    content: 'זהירות 100kW',
                    enabled: true,
                    position: 'end',
                    backgroundColor: '#ffc107',
                    color: '#333',
                    font: { size: 11 }
                }
            };
            annotations.warningLine = {
                type: 'line',
                yMin: 500,
                yMax: 500,
                borderColor: '#fd7e14',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                    content: 'אזהרה 500kW',
                    enabled: true,
                    position: 'end',
                    backgroundColor: '#fd7e14',
                    color: 'white',
                    font: { size: 11 }
                }
            };
            annotations.criticalLine = {
                type: 'line',
                yMin: 1000,
                yMax: 1000,
                borderColor: '#dc3545',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                    content: 'קריטי 1000kW',
                    enabled: true,
                    position: 'end',
                    backgroundColor: '#dc3545',
                    color: 'white',
                    font: { size: 11 }
                }
            };
        }

        const chart = new Chart(ctx, {
            type: 'line',
            data: {
                datasets: [{
                    label: label,
                    data: formattedData,

                    // צבע הנקודות - כל נקודה לפי הערך שלה
                    pointBackgroundColor: formattedData.map(p => getColorByValue(p.y)),
                    pointBorderColor: formattedData.map(p => getColorByValue(p.y)),
                    pointRadius: 3,
                    pointHoverRadius: 6,

                    // צבע הקו בין נקודות - לפי הערך של הנקודה הנוכחית
                    segment: {
                        borderColor: (ctx) => {
                            // ctx.p1 היא הנקודה הבאה (הימנית)
                            // נצבע כל סגמנט לפי הערך הגבוה יותר מבין שתי הנקודות
                            const v1 = ctx.p0.parsed.y;
                            const v2 = ctx.p1.parsed.y;
                            const maxVal = Math.max(v1, v2);
                            return getColorByValue(maxVal);
                        },
                        // צבע המילוי מתחת לקו - לפי אותו עיקרון
                        backgroundColor: (ctx) => {
                            const v1 = ctx.p0.parsed.y;
                            const v2 = ctx.p1.parsed.y;
                            const maxVal = Math.max(v1, v2);
                            const baseColor = getColorByValue(maxVal);
                            // הוספת שקיפות לצבע המילוי
                            return baseColor + '22'; // 22 hex = ~13% opacity
                        }
                    },

                    tension: 0.2,
                    fill: true,
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: {
                    mode: 'index',
                    intersect: false
                },
                plugins: {
                    tooltip: {
                        enabled: true,
                        mode: 'index',
                        intersect: false,
                        callbacks: {
                            title: function (tooltipItems) {
                                const date = new Date(tooltipItems[0].parsed.x);
                                return date.toLocaleString('he-IL');
                            },
                            label: function (context) {
                                const value = context.parsed.y;
                                let thresholdLabel = '';
                                if (isTemperature) {
                                    if (value >= 29) thresholdLabel = ' ⚠️ קריטי';
                                    else if (value >= 27) thresholdLabel = ' ⚠️ אזהרה';
                                } else if (isPower) {
                                    const kw = value;
                                    if (kw >= 1000) thresholdLabel = ' ⚠️ קריטי';
                                    else if (kw >= 500) thresholdLabel = ' ⚠️ אזהרה';
                                    else if (kw >= 100) thresholdLabel = ' ⚠️ זהירות';
                                }
                                return `${context.dataset.label}: ${value.toFixed(2)}${thresholdLabel}`;
                            },
                            labelColor: function (context) {
                                const value = context.parsed.y;
                                const bgColor = getColorByValue(value);
                                return {
                                    borderColor: bgColor,
                                    backgroundColor: bgColor
                                };
                            }
                        }
                    },
                    legend: {
                        display: false,
                        position: 'top',
                        labels: {
                            font: { size: 14 }
                        }
                    },
                    annotation: {
                        annotations: annotations
                    }
                },
                scales: {
                    x: {
                        type: 'time',
                        time: {
                            unit: 'minute',
                            displayFormats: {
                                minute: 'HH:mm',
                                hour: 'HH:mm'
                            }
                        },
                        title: {
                            display: true,
                            text: 'זמן',
                            font: { size: 14 }
                        },
                        ticks: {
                            font: { size: 12 }
                        }
                    },
                    y: {
                        title: {
                            display: true,
                            text: label,
                            font: { size: 14 }
                        },
                        ticks: {
                            font: { size: 12 }
                        }
                    }
                }
            }
        });

        ctx.canvas.chart = chart;
    }

    /**
     * החלפת לשונית במטריקות צריכת חשמל וטמפרטורה
     * @param {Event} event - אירוע הלחיצה
     * @param {string} tabId - מזהה הלשונית
     */
    switchMetricsTab(event, tabId) {
        // הסרת מחלקת active מכל הלשוניות
        const tabButtons = document.querySelectorAll('.tab-button');
        tabButtons.forEach(button => button.classList.remove('active'));

        // הסרת מחלקת active מכל תוכן הלשוניות
        const tabPanes = document.querySelectorAll('.tab-pane');
        tabPanes.forEach(pane => pane.classList.remove('active'));

        // הוספת מחלקת active ללשונית שנלחצה
        event.currentTarget.classList.add('active');

        // הוספת מחלקת active לתוכן הלשונית המתאימה
        document.getElementById(tabId).classList.add('active');
    }

    /**
     * הצגת מודל מותאם אישית
     * @param {string} title - כותרת המודל
     * @param {string} content - תוכן המודל
     * @param {string} size - גודל המודל (sm, md, lg)
     */
    showCustomModal(title, content, size = 'md') {
        // בדיקה אם המודל כבר קיים
        let modal = document.getElementById('customModal');

        if (!modal) {
            // יצירת המודל
            const modalHTML = `
            <div id="customModal" class="modal-overlay">
                <div class="modal-content metrics-graph-modal custom-modal ${size}">
                    <div class="modal-header">
                        <h3 id="customModalTitle"></h3>
                        <button class="modal-close" onclick="dataCenterManager.closeCustomModal()">
                            <i class="fas fa-times"></i>
                        </button>
                    </div>
                    <div id="customModalBody" class="modal-body"></div>
                </div>
            </div>
        `;

            document.body.insertAdjacentHTML('beforeend', modalHTML);
            modal = document.getElementById('customModal');
        }

        // עדכון תוכן המודל
        document.getElementById('customModalTitle').textContent = title;
        document.getElementById('customModalBody').innerHTML = content;

        // הצגת המודל
        modal.style.display = 'flex';
    }

    /**
     * סגירת מודל מותאם אישית
     */
    closeCustomModal() {
        const modal = document.getElementById('customModal');
        if (modal) {
            modal.style.display = 'none';
        }
    }

    /**
     * בדיקה אם כל הנתונים נטענו
     * @returns {boolean} - האם כל הנתונים נטענו
     */
    areAllDataCentersLoaded() {
        return this.dataLoadingStatus.PT && this.dataLoadingStatus.RG;
    }

    /**
     * הצגת חדר שרתים
     * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
     */
    async showDataCenter(dataCenterType) {
        if (typeof dataCenterType === 'string' && dataCenterType.startsWith('layout:')) {
            this.addScrapListButton();
            return this.showLayoutRoom(dataCenterType.slice('layout:'.length));
        }
        this.currentDataCenter = dataCenterType;
        this.createDataCenterModal();
        if (typeof this.syncFreeSpaceLimit === 'function') {
            this.syncFreeSpaceLimit(42);
        }

        // עדכון כותרת
        const title = document.getElementById('dataCenterTitle');
        if (!title) {
            console.error('dataCenterTitle element not found');
            return;
        }
        title.textContent = dataCenterType === 'PT'
            ? 'מפת אתר פתח תקווה'
            : 'מפת אתר רמת גן';

        // איפוס UI חיפושים
        const freeSpaceResultsInfo = document.getElementById('freeSpaceResultsInfo');
        if (freeSpaceResultsInfo) freeSpaceResultsInfo.style.display = 'none';

        const searchResultsInfo = document.getElementById('searchResultsInfo');
        if (searchResultsInfo) searchResultsInfo.style.display = 'none';

        const searchInput = document.getElementById('dataCenterSearchInput');
        if (searchInput) searchInput.value = '';

        // איפוס נתוני חיפוש מקום פנוי
        this.lastFreeSpaceResults = [];
        this.lastSearchTerm = '';

        // הצג את המודל מיד עם אינדיקציית טעינה
        this.showDataCenterLoadingIndicator(dataCenterType);
        document.getElementById('dataCenterModal').style.display = 'flex';

        try {
            // בדיקה אם הנתונים כבר נטענו
            if (!this.dataLoadingStatus[dataCenterType]) {
                await this.loadRacksData(dataCenterType);
            }

            // עדכון התצוגה עם הנתונים
            const container = document.getElementById('dataCenterContainer');
            container.innerHTML = this.generateDataCenterHTML(dataCenterType);
            this.setupRackEventListeners();
            this.addScrapListButton();

            // *** הפעל סקייל רספונסיבי ***
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    this.applyResponsiveScale();
                    this.setupResizeObserver();
                });
            });

            // *** הוסף: טעינת אינדיקטורי תיעוד לכל הארונות ***
            // ברקע - לא חוסם את הטעינה
            this.loadAllRacksDocumentationIndicators(dataCenterType);

            if (this.dataLoadingStatus[dataCenterType]) {
                this.checkAndUpdateRefreshButton(dataCenterType);
            }

            // *** הפעל סקייל רספונסיבי ***
            // המתן לרינדור
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    this.applyResponsiveScale();
                    this.setupResizeObserver();
                });
            });

            // בדיקה אם יש עדכונים זמינים לחדר זה - רק אם הטעינה הצליחה
            if (this.dataLoadingStatus[dataCenterType]) {
                this.checkAndUpdateRefreshButton(dataCenterType);
            }
        } catch (error) {
            console.error(`Error loading ${dataCenterType} data:`, error);
            const container = document.getElementById('dataCenterContainer');
            container.innerHTML = `
            <div class="error-message">
                <i class="fas fa-exclamation-triangle"></i> 
                שגיאה בטעינת נתונים: ${error.message}
            </div>`;
        }
    }


    /**
     * בדיקה ועדכון כפתור הרענון עבור חדר שרתים ספציפי
     */
    async checkAndUpdateRefreshButton(dataCenterType) {
        if (!dataCenterType) return; // אם לא הועבר סוג חדר שרתים, נצא מהפונקציה

        const hasChanges = await this.checkSourceFilesModified(dataCenterType);
        const refreshButton = document.getElementById('refreshCurrentDataCenter');

        if (refreshButton) {
            if (hasChanges) {
                refreshButton.style.display = 'flex';
                refreshButton.classList.add('has-updates');
                refreshButton.setAttribute('title', 'יש שינויים בקובץ המקור - לחץ לרענון');
            } else {
                refreshButton.style.display = 'none';
                refreshButton.classList.remove('has-updates');
                refreshButton.setAttribute('title', 'רענן נתונים מהמקור');
            }
        }
    }

    /**
     * רענון ידני של נתוני הארונות
     */
    async refreshRacksData() {
        // הצגת מצב טעינה
        const container = document.getElementById('dataCenterContainer');
        container.innerHTML = '<div class="loading-spinner"><i class="fas fa-spinner fa-spin"></i><span>מרענן נתונים...</span></div>';

        try {
            // קודם כל מחיקת קבצי הקאש בשרת
            const clearCacheResponse = await fetch('/DataCenter/ClearCache', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            if (!clearCacheResponse.ok) {
                throw new Error('שגיאה במחיקת קבצי הקאש');
            }

            // איפוס נתוני הארונות ומצב הטעינה
            this.racksData = {
                PT: {},
                RG: {}
            };
            this.dataLoadingStatus = {
                PT: false,
                RG: false
            };

            // טעינת נתונים מחדש במקביל
            await Promise.all([
                this.loadRacksData('PT'),
                this.loadRacksData('RG')
            ]);

            // עדכון התצוגה
            if (this.currentDataCenter) {
                container.innerHTML = this.generateDataCenterHTML(this.currentDataCenter);
                this.setupRackEventListeners();
            }

            // הודעת הצלחה
            this._notify('הנתונים רועננו בהצלחה מהמקור', 'success');

        } catch (error) {
            console.error('Error refreshing racks data:', error);

            // הצגת הודעת שגיאה
            container.innerHTML = `<div class="error-message"><i class="fas fa-exclamation-triangle"></i> שגיאה ברענון נתונים: ${error.message}</div>`;
        }
    }

    // ─────────────────────────────────────────────────────────────
    //  S C R A P   M A N A G E M E N T   -   מערכת גריטה
    // ─────────────────────────────────────────────────────────────

    /**
     * הצגת דיאלוג אישור מחיקה עם אפשרות גריטה
     * @private
     */
    _showScrapConfirmDialog(position, equipment) {
        // הסרת דיאלוג קודם
        const existing = document.getElementById('scrapConfirmDialog');
        if (existing) existing.remove();

        const siteName = this.getDataCenterDisplayName(this.currentDataCenter);

        const div = document.createElement('div');
        div.id = 'scrapConfirmDialog';
        div.style.cssText = `
        position: fixed !important;
        top: 0 !important;
        left: 0 !important;
        width: 100% !important;
        height: 100% !important;
        background: rgba(0,0,0,0.7) !important;
        z-index: 999999 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
    `;

        div.innerHTML = `
        <div class="scrap-confirm-box">
            <!-- כותרת -->
            <div class="scrap-confirm-header">
                <i class="fas fa-trash-alt"></i>
                <strong>הסרת ציוד מהארון</strong>
            </div>

            <!-- גוף -->
            <div class="scrap-confirm-body">
                <p class="scrap-confirm-text">
                    האם להסיר את הציוד
                    <strong>"${this._escapeHtml(equipment)}"</strong>
                    ממיקום U${position}?
                </p>

                <!-- שאלת גריטה -->
                <div class="scrap-confirm-scrap-section">
                    <label class="scrap-confirm-label">
                        <input type="checkbox" 
                               id="scrapCheckbox"
                               checked
                               style="width:18px; height:18px; cursor:pointer; accent-color:#dc3545;">
                        <span>
                            <i class="fas fa-recycle" style="color:#856404;"></i>
                            הציוד מיועד לגריטה
                        </span>
                    </label>
                    <p class="scrap-confirm-hint">
                        הציוד יועבר לרשימת הגריטה של אתר ${siteName}
                    </p>
                </div>

                <!-- שדה הערות -->
                <div id="scrapNotesContainer" class="scrap-notes-container">
                    <label class="scrap-notes-label">
                        הערות (אופציונלי):
                    </label>
                    <input type="text"
                           id="scrapNotesInput"
                           placeholder="סיבת הגריטה, מספר סידורי וכו'..."
                           class="scrap-notes-input">
                </div>
            </div>

            <!-- כפתורים -->
            <div class="scrap-confirm-footer">
                <button id="scrapCancelBtn" class="scrap-btn-cancel">
                    <i class="fas fa-times"></i> ביטול
                </button>
                <button id="scrapExecuteBtn" class="scrap-btn-execute">
                    <i class="fas fa-trash"></i> הסר
                </button>
            </div>
        </div>
    `;

        document.body.appendChild(div);

        // אירועים - אחרי שהאלמנט נוסף ל-DOM
        document.getElementById('scrapNotesContainer').style.display = 'block';

        document.getElementById('scrapCheckbox')
            .addEventListener('change', function () {
                document.getElementById('scrapNotesContainer').style.display =
                    this.checked ? 'block' : 'none';
            });

        document.getElementById('scrapCancelBtn')
            .addEventListener('click', () => {
                document.getElementById('scrapConfirmDialog').remove();
            });

        document.getElementById('scrapExecuteBtn')
            .addEventListener('click', () => {
                this._executeRemoveWithScrap(position, equipment);
            });
    }

    /**
     * ביצוע המחיקה עם/בלי גריטה
     * @param {number} position  - מיקום U
     * @param {string} equipment - שם הציוד
     */
    async _executeRemoveWithScrap(position, equipment) {
        const checkbox = document.getElementById('scrapCheckbox');
        const notesInput = document.getElementById('scrapNotesInput');
        const sendToScrap = checkbox?.checked ?? false;
        const notes = notesInput?.value?.trim() ?? '';

        // סגירת הדיאלוג
        document.getElementById('scrapConfirmDialog')?.remove();

        if (!this.currentRack) return;

        try {
            if (sendToScrap) {
                // מחיקה + גריטה בפעולה אחת
                const response = await fetch('/DataCenter/RemoveEquipmentToScrap', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        equipment: equipment,
                        rackId: this.currentRack.id,
                        startPosition: position,
                        sizeUnits: this._getSizeUnitsFromRack(position, equipment),
                        type: this._getTypeFromRack(position, equipment),
                        dataCenterType: this.currentDataCenter,
                        removedBy: this.currentUser?.username ?? 'Unknown',
                        notes: notes
                    })
                });

                const data = await response.json();

                if (data.success) {
                    this._notify('הציוד הוסר מהארון והועבר לרשימת הגריטה', 'success');
                    this._removeFromLocalCache(position, equipment);
                    await this.showRackDetails(this.currentRack.id);
                } else {
                    this._notify(`שגיאה: ${data.error}`, 'error');
                }

            } else {
                // מחיקה רגילה ללא גריטה
                await this.removeEquipment(
                    this.currentRack.id,
                    this.currentDataCenter,
                    position,
                    equipment
                );
            }
        } catch (error) {
            console.error('Error removing equipment:', error);
            this._notify(`שגיאה בהסרת ציוד: ${error.message}`, 'error');
        }
    }

    /**
     * עזר: קבלת גודל ציוד מהנתונים המקומיים
     * @private
     */
    _getSizeUnitsFromRack(position, equipment) {
        if (!this.currentRack?.data) return 1;
        const item = this.currentRack.data.find(i => {
            const pos = i.startPosition || i.StartPosition || 0;
            const nm = i.equipment || i.Equipment || '';
            return pos === position &&
                nm.toLowerCase() === equipment.toLowerCase();
        });
        return item?.size_units || item?.SizeUnits || 1;
    }

    /**
     * עזר: קבלת סוג ציוד מהנתונים המקומיים
     * @private
     */
    _getTypeFromRack(position, equipment) {
        if (!this.currentRack?.data) return 'other';
        const item = this.currentRack.data.find(i => {
            const pos = i.startPosition || i.StartPosition || 0;
            const nm = i.equipment || i.Equipment || '';
            return pos === position &&
                nm.toLowerCase() === equipment.toLowerCase();
        });
        return item?.type || item?.Type || 'other';
    }

    /**
     * עזר: הסרת ציוד מהקאש המקומי
     * @private
     */
    _removeFromLocalCache(position, equipment) {
        const dc = this.currentDataCenter;
        const id = this.currentRack?.id;
        if (!dc || !id || !this.racksData[dc]?.[id]) return;

        const arr = this.racksData[dc][id];
        const idx = arr.findIndex(i => {
            const pos = i.startPosition || i.StartPosition || 0;
            const nm = i.equipment || i.Equipment || '';
            return pos === position &&
                nm.toLowerCase() === equipment.toLowerCase();
        });
        if (idx !== -1) arr.splice(idx, 1);
        if (this.currentRack) this.currentRack.data = arr;
    }

    /**
     * עזר: escape HTML למניעת XSS
     * @param {string}  str
     * @param {boolean} forAttr - שימוש בתוך attribute
     * @private
     */
    _escapeHtml(str, forAttr = false) {
        if (!str) return '';
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": forAttr ? '&#39;' : '&#039;'
        };
        return str.replace(/[&<>"']/g, m => map[m]);
    }

    // ─────────────────────────────────────────────────────────────
    //  S C R A P   L I S T   M O D A L
    // ─────────────────────────────────────────────────────────────

    /**
     * יצירת מודל רשימת גריטה (נקרא פעם אחת)
     */
    createScrapListModal() {
        if (document.getElementById('scrapListModal')) return;

        const modalHTML = `
    <div id="scrapListModal" class="modal-overlay">
        <div class="modal-content" style="max-width:960px; width:95%;">

            <div class="modal-header">
                <h3>
                    <i class="fas fa-recycle" style="color:#dc3545;"></i>
                    רשימת ציודים לגריטה -
                    <span id="scrapListTitle"></span>
                </h3>
                <button class="modal-close"
                        onclick="dataCenterManager.closeScrapListModal()">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <div class="modal-body" style="padding:0;">
                <div id="scrapListContent" style="padding:16px;">
                </div>
            </div>

            <div class="modal-footer">
                <button class="btn-primary"
                        onclick="dataCenterManager.exportScrapToExcel()">
                    <i class="fas fa-file-excel"></i> ייצוא לאקסל
                </button>
                <button class="btn-cancel"
                        onclick="dataCenterManager.closeScrapListModal()">
                    <i class="fas fa-times"></i> סגור
                </button>
            </div>
        </div>
    </div>`;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
    }

    /**
     * הצגת רשימת גריטה לאתר הנוכחי
     */
    async showScrapList() {
        this.createScrapListModal();

        const titleEl = document.getElementById('scrapListTitle');
        const contentEl = document.getElementById('scrapListContent');

        if (titleEl) {
            titleEl.textContent = this.getDataCenterDisplayName(this.currentDataCenter);
        }

        contentEl.innerHTML = `
        <div class="loading-spinner">
            <i class="fas fa-spinner fa-spin"></i>
            <span>טוען רשימת גריטה...</span>
        </div>`;

        document.getElementById('scrapListModal').style.display = 'flex';

        try {
            const response = await fetch(
                `/DataCenter/GetScrapItems?dataCenterType=${this.currentDataCenter}`
            );

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            if (!data.success) throw new Error(data.error || 'שגיאה בטעינה');

            this._renderScrapList(data.items || [], contentEl);

        } catch (error) {
            console.error('Error loading scrap list:', error);
            contentEl.innerHTML = `
            <div class="error-message">
                <i class="fas fa-exclamation-triangle"></i>
                שגיאה בטעינת רשימת הגריטה: ${error.message}
            </div>`;
        }
    }

    /**
     * סגירת מודל רשימת גריטה
     */
    closeScrapListModal() {
        const modal = document.getElementById('scrapListModal');
        if (modal) modal.style.display = 'none';
    }

    /**
     * רינדור טבלת הגריטה
     * @param {Array}       items     - פריטי הגריטה
     * @param {HTMLElement} container - אלמנט היעד
     * @private
     */
    _renderScrapList(items, container) {
        const addButton = this.canEdit ? `
            <button id="addManualScrapBtn"
                    onclick="dataCenterManager._showAddManualScrapDialog()"
                    style="
                        background:#dc3545; color:white; border:none;
                        border-radius:4px; padding:8px 14px;
                        cursor:pointer; font-size:0.9rem;
                        display:flex; align-items:center; gap:6px;
                    ">
                <i class="fas fa-plus"></i> הוסף ציוד ידנית
            </button>` : '';

        if (items.length === 0) {
            container.innerHTML = `
            <div style="display:flex; justify-content:flex-end; 
                        margin-bottom:16px;">
                ${addButton}
            </div>
            <div style="text-align:center; padding:40px; color:#6c757d;">
                <i class="fas fa-check-circle"
                   style="font-size:3rem; color:#28a745;
                          display:block; margin-bottom:12px;"></i>
                <p style="font-size:1.1rem; margin:0;">
                    אין ציודים ממתינים לגריטה באתר זה
                </p>
            </div>`;
            return;
        }

        // מיון: חדש ראשון
        const sorted = [...items].sort(
            (a, b) => new Date(b.removedAt) - new Date(a.removedAt)
        );


        const thStyle = `
        padding:10px 12px;
        text-align:right;
        font-weight:600;
        color:#495057;
        white-space:nowrap;`;

        const tdStyle = `
        padding:9px 12px;
        border-bottom:1px solid #dee2e6;
        vertical-align:middle;
        text-align: center;`;

        const typeLabels = {
            server: 'שרת', switch: 'מתג',
            storage: 'אחסון', other: 'אחר'
        };
        const typeColors = {
            server: '#d4edda', switch: '#cce5ff',
            storage: '#fff3cd', other: '#f8f9fa'
        };

        let rows = '';
        sorted.forEach(item => {
            const dateStr = item.removedAt
                ? new Date(item.removedAt).toLocaleString('he-IL', {
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit',
                    timeZone: 'UTC'   // ← הוספה זו מונעת המרת אזור זמן
                })
                : '-';

            const typeLabel = typeLabels[item.type] || 'אחר';
            const typeBg = typeColors[item.type] || '#f8f9fa';

            // encode בטוח לשימוש ב-data-attribute
            const safeEquipment = this._escapeHtml(item.equipment);
            const safeRackId = this.getRackName(item.rackId);
            const safeRemovedAt = this._escapeHtml(item.removedAt);

            rows += `
        <tr class="scrap-row"
            data-equipment="${safeEquipment}"
            data-rack-id="${safeRackId}"
            data-start-position="${item.startPosition}"
            data-removed-at="${safeRemovedAt}">

            <td style="${tdStyle}">
                <strong>${safeEquipment}</strong>
            </td>
            <td style="${tdStyle}">${safeRackId}</td>
            <td style="${tdStyle}; text-align:center;">
                U${item.startPosition}
                ${item.sizeUnits > 1
                    ? `– U${item.startPosition + item.sizeUnits - 1}` : ''}
            </td>
            <td style="${tdStyle}; text-align:center;">
                ${item.sizeUnits}U
            </td>
            <td style="${tdStyle}; text-align:center;">
                <span style="
                    background:${typeBg};
                    padding:2px 8px;
                    border-radius:12px;
                    font-size:0.82rem;">
                    ${typeLabel}
                </span>
            </td>
            <td style="${tdStyle}; font-size:0.85rem; color:#6c757d;">
                ${dateStr}
            </td>
            <td style="${tdStyle}; font-size:0.85rem;">
                ${this._escapeHtml(item.removedBy) || '-'}
            </td>
            <td style="${tdStyle}; font-size:0.85rem; color:#6c757d; max-width:180px;">
                ${this._escapeHtml(item.notes) || '-'}
            </td>
            <td style="${tdStyle}; text-align:center; white-space:nowrap;">
                ${this.canEdit ? `
                <button class="btn-cancel"
                        style="font-size:0.8rem; padding:4px 10px;"
                        title="הסר מרשימת הגריטה (לאחר שנשלח)"
                        onclick="dataCenterManager._confirmRemoveFromScrap(this)">
                    <i class="fas fa-check"></i> טופל
                </button>` : ''}
            </td>
        </tr>`;
        });

        container.innerHTML = `
    <div style="display:flex; justify-content:space-between;
                align-items:center; margin-bottom:12px; flex-shrink:0;">
        <div style="color:#6c757d; font-size:0.9rem;">
            סה"כ <strong>${items.length}</strong> פריטים ממתינים לגריטה
        </div>
        ${addButton}
    </div>
    <div style="overflow-x:auto; overflow-y:auto; max-height:55vh;">
        <table style="width:100%; border-collapse:collapse; font-size:0.9rem;">
            <thead>
                <tr style="background:#f8f9fa; border-bottom:2px solid #dee2e6;">
                    <th style="${thStyle}">שם ציוד</th>
                    <th style="${thStyle}">ארון</th>
                    <th style="${thStyle}">מיקום U</th>
                    <th style="${thStyle}">גודל</th>
                    <th style="${thStyle}">סוג</th>
                    <th style="${thStyle}">תאריך הסרה</th>
                    <th style="${thStyle}">הוסר ע"י</th>
                    <th style="${thStyle}">הערות</th>
                    <th style="${thStyle}">פעולות</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    </div>`;
    }

    /**
     * אישור הסרת פריט מרשימת הגריטה (לאחר שטופל)
     * @param {HTMLElement} btn - כפתור "טופל" שנלחץ
     */
    _confirmRemoveFromScrap(btn) {
        if (!this.canEdit) {
            this._notify('אין הרשאה לביצוע פעולה זו', 'warning');
            return;
        }
        const row = btn.closest('tr.scrap-row');
        const equipment = row.getAttribute('data-equipment');
        const rackId = row.getAttribute('data-rack-id');
        const startPos = parseInt(row.getAttribute('data-start-position'));
        const removedAt = row.getAttribute('data-removed-at');

        if (!confirm(
            `האם לסמן את "${equipment}" כטופל ולהסיר מרשימת הגריטה?`
        )) return;

        this._removeFromScrapList(equipment, rackId, startPos, removedAt, row);
    }

    _showAddManualScrapDialog() {
        // הסרת דיאלוג קודם
        const existing = document.getElementById('addManualScrapDialog');
        if (existing) existing.remove();

        const siteName = this.getDataCenterDisplayName(this.currentDataCenter);

        // בניית רשימת ארונות זמינים
        const racksData = this.racksData[this.currentDataCenter] || {};
        const rackIds = Object.keys(racksData).sort();
        const rackOptions = rackIds.map(id =>
            `<option value="${id}">${id}</option>`
        ).join('');

        const div = document.createElement('div');
        div.id = 'addManualScrapDialog';
        div.style.cssText = `
        position: fixed !important;
        top: 0 !important;
        left: 0 !important;
        width: 100% !important;
        height: 100% !important;
        background: rgba(0,0,0,0.7) !important;
        z-index: 999999 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
    `;

        div.innerHTML = `
        <div style="
            background: white;
            border-radius: 8px;
            width: 520px;
            max-width: 95vw;
            box-shadow: 0 10px 40px rgba(0,0,0,0.4);
            overflow: hidden;
            font-family: Arial, sans-serif;
            direction: rtl;
        ">
            <!-- כותרת -->
            <div style="
                background: #dc3545;
                color: white;
                padding: 16px 20px;
                display: flex;
                align-items: center;
                justify-content: space-between;
            ">
                <div style="display:flex; align-items:center; gap:10px;">
                    <i class="fas fa-plus-circle"></i>
                    <strong>הוספת ציוד ידנית לגריטה - ${siteName}</strong>
                </div>
                <button onclick="document.getElementById('addManualScrapDialog').remove()"
                    style="background:none; border:none; color:white; 
                           cursor:pointer; font-size:18px; padding:0;">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <!-- גוף -->
            <div style="padding: 20px; display:flex; flex-direction:column; gap:14px;">
                
                <!-- שם ציוד -->
                <div>
                    <label style="display:block; font-size:0.85rem; 
                                  color:#555; margin-bottom:4px; font-weight:600;">
                        <i class="fas fa-server" style="color:#dc3545;"></i>
                        שם הציוד <span style="color:red;">*</span>
                    </label>
                    <div style="position:relative;">
                        <input type="text" 
                               id="manualScrapEquipment"
                               placeholder="הקלד שם ציוד לחיפוש..."
                               style="
                                   width:100%; box-sizing:border-box;
                                   padding:8px 10px;
                                   border:1px solid #ced4da;
                                   border-radius:4px;
                                   font-size:0.9rem;
                               ">
                        <div id="manualScrapEquipmentDropdown" 
                             style="display:none; position:absolute; 
                                    top:100%; right:0; left:0;
                                    background:white; border:1px solid #ced4da;
                                    border-top:none; border-radius:0 0 4px 4px;
                                    max-height:180px; overflow-y:auto;
                                    z-index:10; box-shadow:0 4px 8px rgba(0,0,0,0.1);">
                        </div>
                    </div>
                </div>

                <!-- שורה: ארון + מיקום U + גודל -->
                <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px;">
                    <div>
                        <label style="display:block; font-size:0.85rem; 
                                      color:#555; margin-bottom:4px; font-weight:600;">
                            ארון <span style="color:red;"></span>
                        </label>
                        <select id="manualScrapRackId"
                                style="
                                    width:100%; padding:8px;
                                    border:1px solid #ced4da;
                                    border-radius:4px; font-size:0.9rem;
                                ">
                            <option value="">-- בחר ארון --</option>
                            ${rackOptions}
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-size:0.85rem; 
                                      color:#555; margin-bottom:4px; font-weight:600;">
                            מיקום U <span style="color:red;"></span>
                        </label>
                        <input type="number" 
                               id="manualScrapPosition"
                               min="1" max="42" placeholder="1-42"
                               style="
                                   width:100%; box-sizing:border-box;
                                   padding:8px; border:1px solid #ced4da;
                                   border-radius:4px; font-size:0.9rem;
                               ">
                    </div>
                    <div>
                        <label style="display:block; font-size:0.85rem; 
                                      color:#555; margin-bottom:4px; font-weight:600;">
                            גודל (U)
                        </label>
                        <input type="number" 
                               id="manualScrapSize"
                               min="1" max="42" value="1"
                               style="
                                   width:100%; box-sizing:border-box;
                                   padding:8px; border:1px solid #ced4da;
                                   border-radius:4px; font-size:0.9rem;
                               ">
                    </div>
                </div>

                <!-- סוג ציוד -->
                <div>
                    <label style="display:block; font-size:0.85rem; 
                                  color:#555; margin-bottom:4px; font-weight:600;">
                        סוג ציוד
                    </label>
                    <select id="manualScrapType"
                            style="
                                width:100%; padding:8px;
                                border:1px solid #ced4da;
                                border-radius:4px; font-size:0.9rem;
                            ">
                        <option value="other">אחר</option>
                        <option value="server">שרת</option>
                        <option value="switch">מתג</option>
                        <option value="storage">אחסון</option>
                    </select>
                </div>

                <!-- הערות -->
                <div>
                    <label style="display:block; font-size:0.85rem; 
                                  color:#555; margin-bottom:4px; font-weight:600;">
                        הערות (אופציונלי)
                    </label>
                    <input type="text" 
                           id="manualScrapNotes"
                           placeholder="סיבת הגריטה, מספר סידורי וכו'..."
                           style="
                               width:100%; box-sizing:border-box;
                               padding:8px; border:1px solid #ced4da;
                               border-radius:4px; font-size:0.9rem;
                           ">
                </div>

                <!-- הודעת שגיאה -->
                <div id="manualScrapError" 
                     style="display:none; color:#dc3545; 
                            font-size:0.85rem; padding:8px;
                            background:#fff5f5; border-radius:4px;
                            border:1px solid #f5c6cb;">
                </div>
            </div>

            <!-- כפתורים -->
            <div style="
                padding: 12px 20px;
                background: #f8f9fa;
                display: flex;
                justify-content: flex-end;
                gap: 10px;
                border-top: 1px solid #dee2e6;
            ">
                <button onclick="document.getElementById('addManualScrapDialog').remove()"
                        style="
                            padding:8px 18px;
                            border:1px solid #6c757d;
                            background:white;
                            border-radius:4px;
                            cursor:pointer;
                            font-size:0.9rem;
                        ">
                    <i class="fas fa-times"></i> ביטול
                </button>
                <button id="manualScrapSubmitBtn"
                        onclick="dataCenterManager._submitManualScrap()"
                        style="
                            padding:8px 18px;
                            background:#dc3545;
                            color:white;
                            border:none;
                            border-radius:4px;
                            cursor:pointer;
                            font-size:0.9rem;
                        ">
                    <i class="fas fa-recycle"></i> הוסף לגריטה
                </button>
            </div>
        </div>
    `;

        document.body.appendChild(div);

        // הגדרת autocomplete לשדה שם הציוד
        this._setupManualScrapAutocomplete();

        // מאזין לשינוי ארון - עדכון סוג ציוד אוטומטי
        document.getElementById('manualScrapRackId')
            .addEventListener('change', () => {
                this._updateManualScrapTypeFromRack();
            });
    }

    _setupManualScrapAutocomplete() {
        const input = document.getElementById('manualScrapEquipment');
        const dropdown = document.getElementById('manualScrapEquipmentDropdown');
        const rackSelect = document.getElementById('manualScrapRackId');
        const positionInput = document.getElementById('manualScrapPosition');
        const sizeInput = document.getElementById('manualScrapSize');
        const typeSelect = document.getElementById('manualScrapType');

        if (!input || !dropdown) return;

        const equipmentList = this.getAllEquipmentList();

        input.addEventListener('input', () => {
            const searchTerm = input.value.toLowerCase().trim();

            if (searchTerm.length < 2) {
                dropdown.style.display = 'none';
                return;
            }

            // סינון לפי חדר נוכחי בלבד
            const filtered = equipmentList.filter(equip =>
                equip.dataCenterType === this.currentDataCenter &&
                equip.name.toLowerCase().includes(searchTerm)
            ).slice(0, 12);

            if (filtered.length === 0) {
                dropdown.style.display = 'none';
                return;
            }

            dropdown.innerHTML = filtered.map(equip => `
            <div class="autocomplete-item"
                 data-name="${this._escapeHtml(equip.name, true)}"
                 data-rack="${this._escapeHtml(equip.rackId, true)}"
                 data-position="${equip.position}"
                 style="
                     padding:8px 12px;
                     cursor:pointer;
                     border-bottom:1px solid #f0f0f0;
                     font-size:0.88rem;
                 "
                 onmouseover="this.style.background='#f0f4ff'"
                 onmouseout="this.style.background='white'">
                <strong>${this._escapeHtml(equip.name)}</strong>
                <span style="color:#888; margin-right:8px;">
                    | ${equip.rackId} | U${equip.position}
                </span>
            </div>
        `).join('');

            // אירועי לחיצה על פריטים
            dropdown.querySelectorAll('.autocomplete-item').forEach(item => {
                item.addEventListener('click', () => {
                    const name = item.getAttribute('data-name');
                    const rack = item.getAttribute('data-rack');
                    const position = item.getAttribute('data-position');

                    input.value = name;

                    // עדכון שדות אוטומטי
                    if (rackSelect) rackSelect.value = rack;
                    if (positionInput) positionInput.value = position;

                    // עדכון גודל מהנתונים
                    const equipData = this.racksData[this.currentDataCenter]?.[rack]
                        ?.find(e => {
                            const nm = e.Equipment || e.equipment || '';
                            const pos = e.StartPosition || e.startPosition || 0;
                            return nm === name && pos === parseInt(position);
                        });

                    if (equipData) {
                        const size = equipData.SizeUnits || equipData.size_units || 1;
                        if (sizeInput) sizeInput.value = size;

                        // עדכון סוג
                        const type = equipData.Type || equipData.type || 'other';
                        if (typeSelect) typeSelect.value = type;
                    }

                    dropdown.style.display = 'none';
                });
            });

            dropdown.style.display = 'block';
        });

        // סגירת dropdown בלחיצה מחוץ
        document.addEventListener('click', (e) => {
            const container = document.getElementById('addManualScrapDialog');
            if (container && !container.querySelector(
                '#manualScrapEquipment')?.contains(e.target)) {
                dropdown.style.display = 'none';
            }
        }, { once: false });
    }

    _updateManualScrapTypeFromRack() {
        const rackSelect = document.getElementById('manualScrapRackId');
        const posInput = document.getElementById('manualScrapPosition');
        const equipInput = document.getElementById('manualScrapEquipment');
        const typeSelect = document.getElementById('manualScrapType');

        if (!rackSelect?.value || !this.currentDataCenter) return;

        const rackId = rackSelect.value;
        const rackData = this.racksData[this.currentDataCenter]?.[rackId] || [];

        // אם יש שם ציוד - נסה לזהות סוג
        const equipName = equipInput?.value?.trim();
        if (equipName && typeSelect) {
            const found = rackData.find(e => {
                const nm = e.Equipment || e.equipment || '';
                return nm.toLowerCase() === equipName.toLowerCase();
            });
            if (found) {
                typeSelect.value = found.Type || found.type || 'other';
            }
        }
    }

    async _submitManualScrap() {
        const equipment = document.getElementById('manualScrapEquipment')?.value?.trim();
        const rackId = document.getElementById('manualScrapRackId')?.value;
        const position = parseInt(document.getElementById('manualScrapPosition')?.value);
        const size = parseInt(document.getElementById('manualScrapSize')?.value) || 1;
        const type = document.getElementById('manualScrapType')?.value || 'other';
        const notes = document.getElementById('manualScrapNotes')?.value?.trim() || '';
        const errorEl = document.getElementById('manualScrapError');
        const submitBtn = document.getElementById('manualScrapSubmitBtn');

        // ולידציה
        // ולידציה - רק שם ציוד חובה
        const errors = [];
        if (!equipment) errors.push('יש להזין שם ציוד');

        // ולידציה של מיקום U רק אם הוזן ערך
        if (position && (position < 1 || position > 42))
            errors.push('מיקום U חייב להיות בין 1 ל-42');

        if (errors.length > 0) {
            if (errorEl) {
                errorEl.textContent = errors.join(' | ');
                errorEl.style.display = 'block';
            }
            return;
        }

        // הסתרת שגיאה קודמת
        if (errorEl) errorEl.style.display = 'none';

        // נעילת כפתור
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML =
                '<i class="fas fa-spinner fa-spin"></i> מוסיף...';
        }

        try {
            const response = await fetch('/DataCenter/AddToScrap', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    equipment: equipment,
                    rackId: rackId || '',           // ריק אם לא נבחר
                    startPosition: position || 0,   // 0 אם לא הוזן
                    sizeUnits: size || 1,
                    type: type,
                    dataCenterType: this.currentDataCenter,
                    removedBy: this.currentUser?.username ?? 'Unknown',
                    notes: notes
                })
            });

            const data = await response.json();

            if (data.success) {
                // סגירת הדיאלוג
                document.getElementById('addManualScrapDialog')?.remove();

                this._notify('הציוד נוסף לרשימת הגריטה בהצלחה', 'success');

                // רענון רשימת הגריטה
                await this.showScrapList();
            } else {
                if (errorEl) {
                    errorEl.textContent = data.error || 'שגיאה בהוספה לגריטה';
                    errorEl.style.display = 'block';
                }
            }
        } catch (error) {
            console.error('Error adding to scrap:', error);
            if (errorEl) {
                errorEl.textContent = `שגיאה: ${error.message}`;
                errorEl.style.display = 'block';
            }
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML =
                    '<i class="fas fa-recycle"></i> הוסף לגריטה';
            }
        }
    }

    /**
     * הסרת פריט מרשימת הגריטה בשרת
     * @private
     */
    async _removeFromScrapList(equipment, rackId, startPosition, removedAt, rowEl) {
        try {
            const response = await fetch('/DataCenter/RemoveFromScrap', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    dataCenterType: this.currentDataCenter,
                    equipment,
                    rackId,
                    startPosition,
                    removedAt
                })
            });

            const data = await response.json();

            if (data.success) {
                // אנימציית הסרה
                rowEl.style.transition = 'opacity 0.3s ease';
                rowEl.style.opacity = '0';
                setTimeout(() => {
                    rowEl.remove();
                    // בדיקה אם הטבלה ריקה
                    const tbody = document.querySelector(
                        '#scrapListContent tbody');
                    if (tbody && tbody.children.length === 0) {
                        this._renderScrapList(
                            [],
                            document.getElementById('scrapListContent')
                        );
                    }
                    // עדכון מונה
                    const countEl = document.querySelector(
                        '#scrapListContent strong');
                    if (countEl) {
                        const current = parseInt(countEl.textContent) - 1;
                        countEl.textContent = current;
                    }
                }, 300);

                this._notify('הפריט הוסר מרשימת הגריטה', 'success');
            } else {
                this._notify(`שגיאה: ${data.error}`, 'error');
            }
        } catch (error) {
            console.error('Error removing from scrap:', error);
            this._notify(`שגיאה: ${error.message}`, 'error');
        }
    }

    /**
     * ייצוא רשימת גריטה לאקסל
     */
    async exportScrapToExcel() {
        try {
            const response = await fetch(
                `/DataCenter/GetScrapItems?dataCenterType=${this.currentDataCenter}`
            );
            const data = await response.json();

            if (!data.success || !data.items?.length) {
                this._notify('אין נתונים לייצוא', 'info');
                return;
            }

            this.showGlobalLoader('מכין קובץ אקסל...');

            // טעינת ספריות אם צריך
            await this._loadScriptIfNeeded(
                '/lib/xlsx/exceljs.min.js',
                () => typeof ExcelJS !== 'undefined'
            );
            await this._loadScriptIfNeeded(
                '/lib/xlsx/FileSaver.min.js',
                () => typeof saveAs !== 'undefined'
            );

            const workbook = new ExcelJS.Workbook();
            const siteName =this.getDataCenterDisplayName(this.currentDataCenter);
            const worksheet = workbook.addWorksheet(`רשימת ציוד לגריטה - ${siteName}`);

            // כותרות
            worksheet.columns = [
                { header: 'שם ציוד', key: 'equipment', width: 35 },
                { header: 'ארון', key: 'rackId', width: 12 },
                { header: 'מיקום U', key: 'startPosition', width: 10 },
                { header: 'גודל (U)', key: 'sizeUnits', width: 10 },
                { header: 'סוג', key: 'type', width: 12 },
                { header: 'תאריך הסרה', key: 'removedAt', width: 20 },
                { header: 'הוסר ע"י', key: 'removedBy', width: 16 },
                { header: 'הערות', key: 'notes', width: 30 }
            ];

            // עיצוב כותרת
            const headerRow = worksheet.getRow(1);
            headerRow.font = { bold: true, size: 11 };
            headerRow.fill = {
                type: 'pattern', pattern: 'solid',
                fgColor: { argb: 'FFFFE0B2' }
            };
            headerRow.alignment = { horizontal: 'center' };

            const typeLabels = {
                server: 'שרת', switch: 'מתג',
                storage: 'אחסון', other: 'אחר'
            };

            // נתונים
            data.items.forEach(item => {
                const dateStr = item.removedAt
                    ? new Date(item.removedAt).toLocaleString('he-IL')
                    : '';
                worksheet.addRow({
                    equipment: item.equipment || '',
                    rackId: this.getRackName(item.rackId) || '',
                    startPosition: item.startPosition || 0,
                    sizeUnits: item.sizeUnits || 1,
                    type: typeLabels[item.type] || 'אחר',
                    removedAt: dateStr,
                    removedBy: item.removedBy || '',
                    notes: item.notes || ''
                });
            });

            // מסגרות לכל התאים
            worksheet.eachRow(row => {
                row.eachCell(cell => {
                    cell.border = {
                        top: { style: 'thin' },
                        left: { style: 'thin' },
                        bottom: { style: 'thin' },
                        right: { style: 'thin' }
                    };
                    cell.alignment = {
                        horizontal: 'right',
                        vertical: 'middle'
                    };
                });
            });

            const buffer = await workbook.xlsx.writeBuffer();
            const fileName =
                `רשימת ציוד לגריטה - ${siteName} - ` +
                `${new Date().toLocaleDateString('he-IL')}.xlsx`;

            saveAs(new Blob([buffer]), fileName);
            this.hideGlobalLoader();
            this._notify('קובץ אקסל נוצר בהצלחה', 'success');

        } catch (error) {
            this.hideGlobalLoader();
            console.error('Error exporting scrap to Excel:', error);
            this._notify(`שגיאה בייצוא: ${error.message}`, 'error');
        }
    }

    /**
     * עזר: טעינת סקריפט חיצוני אם לא קיים
     * @param {string}   src       - נתיב הסקריפט
     * @param {Function} checkFn   - פונקציה שמחזירה true אם הספרייה כבר טעונה
     * @private
     */
    _loadScriptIfNeeded(src, checkFn) {
        if (checkFn()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src;
            script.onload = resolve;
            script.onerror = () => reject(new Error(
                `Failed to load script: ${src}`));
            document.head.appendChild(script);
        });
    }

    /**
     * הוספת כפתור "רשימת גריטה" למודל חדר השרתים
     * קרא לפונקציה זו בתוך createDataCenterModal() אחרי יצירת ה-HTML
     */
    addScrapListButton() {
        // בדיקה שהכפתור לא קיים כבר
        if (document.getElementById('showScrapListBtn')) return;

        const footer = document.querySelector('#dataCenterModal .modal-footer');
        if (!footer) return;

        const btn = document.createElement('button');
        btn.id = 'showScrapListBtn';
        btn.className = 'btn-primary';
        btn.style.cssText = `
        background: #dc3545;
        border-color: #dc3545;`;
        btn.innerHTML = `
        <i class="fas fa-recycle"></i> רשימת גריטה`;
        btn.addEventListener('click', () => this.showScrapList());

        // הכנס לפני כפתור "סגור"
        const closeBtn = footer.querySelector('.btn-cancel');
        if (closeBtn) {
            footer.insertBefore(btn, closeBtn);
        } else {
            footer.appendChild(btn);
        }
    }

    /**
    * בדיקה אם יש שינויים בקבצי המקור
    * @param {string} dataCenterType - סוג חדר השרתים (PT או RG)
    * @returns {Promise<boolean>} - האם יש שינויים
    */
    async checkSourceFilesModified(dataCenterType) {
        try {
            const response = await fetch(`/DataCenter/CheckSourceFilesModified?dataCenterType=${dataCenterType}`);

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const result = await response.json();
            return result.hasChanges;
        } catch (error) {
            console.error('Error checking source files:', error);
            return false; // במקרה של שגיאה, נניח שאין שינויים
        }
    }

    /**
     * עדכון כפתור רענון בהתאם לשינויים
     */
    async updateRefreshButton() {
        // בדיקת שינויים רק אם יש חדר שרתים נוכחי
        if (this.currentDataCenter) {
            const hasChanges = await this.checkSourceFilesModified(this.currentDataCenter);

            // עדכון כפתור הרענון הספציפי לחדר הנוכחי
            const refreshButton = document.getElementById('refreshCurrentDataCenter');
            if (refreshButton) {
                if (hasChanges) {
                    refreshButton.style.display = 'flex';
                    refreshButton.classList.add('has-updates');
                    refreshButton.setAttribute('title', 'יש שינויים בקובץ המקור - לחץ לרענון');
                } else {
                    refreshButton.style.display = 'none';
                    refreshButton.classList.remove('has-updates');
                    refreshButton.setAttribute('title', 'רענן נתונים מהמקור');
                }
            }
        }
    }

    /**
    * התחלת רענון אוטומטי של נתוני הארונות
    * @param {number} intervalMinutes - מרווח זמן בדקות בין רענונים
    */
    startAutoRefresh(intervalMinutes = 60) {
        // ניקוי טיימר קודם אם קיים
        if (this.autoRefreshTimer) {
            clearInterval(this.autoRefreshTimer);
        }

        // המרת דקות למילישניות
        const intervalMs = intervalMinutes * 60 * 1000;

        // הגדרת פונקציית הרענון
        const refreshFunction = async () => {
            try {
                // מחיקת קבצי הקאש בשרת
                await fetch('/DataCenter/ClearCache', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    }
                });

                // איפוס נתוני הארונות ומצב הטעינה
                this.racksData = {
                    PT: {},
                    RG: {}
                };
                this.dataLoadingStatus = {
                    PT: false,
                    RG: false
                };

                // טעינת נתונים מחדש במקביל
                await Promise.all([
                    this.loadRacksData('PT'),
                    this.loadRacksData('RG')
                ]);

                // רענון התצוגה אם המודל פתוח
                if (document.getElementById('dataCenterModal').style.display === 'flex' && this.currentDataCenter) {
                    const container = document.getElementById('dataCenterContainer');
                    container.innerHTML = this.generateDataCenterHTML(this.currentDataCenter);
                    this.setupRackEventListeners();
                }
            } catch (error) {
                console.error('Error during auto-refresh:', error);
            }
        };

        // הפעלת הפונקציה מיד בהתחלה
        refreshFunction();

        // הגדרת הטיימר לרענון תקופתי
        this.autoRefreshTimer = setInterval(refreshFunction, intervalMs);

        return true;
    }

    /**
     * עצירת רענון אוטומטי של נתוני הארונות
     */
    stopAutoRefresh() {
        if (this.autoRefreshTimer) {
            clearInterval(this.autoRefreshTimer);
            this.autoRefreshTimer = null;
            return true;
        }
        return false;
    }
}

// יצירת מופע גלובלי
const dataCenterManager = new DataCenterManager();
window.dataCenterManager = dataCenterManager;

// הוספת אירוע לטעינת הדף
function bootDataCenterManager() {
    if (!dataCenterManager.isInitialized) {
        dataCenterManager.initialize();
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootDataCenterManager);
} else if (typeof DataCenterManager.prototype.initRoomLayouts === 'function') {
    bootDataCenterManager();
}
