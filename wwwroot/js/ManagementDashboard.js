// file name: ManagementDashboard.js

class ManagementDashboard {
    constructor(containerId, currentUser) {
        this.containerId = containerId;
        this.currentUser = currentUser;
        this.refreshInterval = null;
        this.AUTO_REFRESH_MS = 60 * 1000;

        this.incidents      = [];
        this.chatMessages   = [];
        this.currentShiftData    = null;
        this.shiftSummaryData    = null;
        this.shiftSummaries      = [];
        this.currentSummaryIndex = 0;
        this.currentSummaryKey   = null;
        this.changesData         = [];

        // [חדש] צוות המשתמש הנוכחי – יטען מהשרת
        this.myTeam = null;

        // [חדש] רשימת יוזרים לניהול הרשאות
        this.allUsers = [];

        // מצב מודל הצ'אט
        this.chatModalOpen = false;

        // [חדש] מונע חיפוש תכוף מדי
        this._searchDebounceTimer = null;
    }

    async initialize() {
        const container = document.getElementById(this.containerId);
        if (!container) return;

        this.addStyles();
        this.render(container);

        // [חדש] טען את הצוות של המשתמש הנוכחי לפני שאר הנתונים
        await this._loadMyTeam();
        await this._loadAllUsers();

        await this.loadAllData();
        this.startAutoRefresh();
        this._initChatTextareaAutoResize();
        this._initSearch();
    }

    // ── [חדש] טען צוות המשתמש ────────────────────────────────
    async _loadMyTeam() {
        try {
            const res  = await fetch('/Management/GetMyTeam');
            const data = await res.json();
            if (data.success) this.myTeam = data.team;
        } catch {
            this.myTeam = 'Dashboard';
        }
    }

    render(container) {
        container.innerHTML = `
        <div class="mgmt-dashboard" dir="rtl">

            <!-- Header -->
            <div class="mgmt-header">
                <h1 class="mgmt-title">
                    <i class="fas fa-chart-line"></i>
                    לוח מנהלים ומוקד
                </h1>

                <!-- [חדש] שדה חיפוש גלובלי -->
                <div class="mgmt-search-wrapper">
                    <i class="fas fa-search mgmt-search-icon"></i>
                    <input type="search"
                           id="mgmtGlobalSearch"
                           class="mgmt-search-input"
                           placeholder="חיפוש בכל הדשבורד..."
                           autocomplete="off"
                           dir="rtl">
                    <button class="mgmt-search-clear"
                            id="mgmtSearchClear"
                            title="נקה חיפוש"
                            style="display:none;"
                            onclick="managementDashboard._clearSearch()">
                        <i class="fas fa-times"></i>
                    </button>
                    <!-- [חדש] תיבת תוצאות חיפוש -->
                    <div id="mgmtSearchResults"
                        class="mgmt-search-results"
                        style="display:none;">
                    </div>
                </div>

                <div class="mgmt-header-actions">
                    <div class="mgmt-last-updated" id="mgmtLastUpdated">
                        טוען...
                    </div>
                    <button class="mgmt-refresh-btn"
                            onclick="managementDashboard.loadAllData()">
                        <i class="fas fa-sync-alt"></i>
                    </button>
                    ${this._canEdit() ? `
                    ${this.currentUser?.role === 'Admin' ? `
                    <button class="mgmt-permissions-btn"
                            onclick="managementDashboard.openPermissionsModal()"
                            title="ניהול הרשאות צוותים">
                        <i class="fas fa-users-cog"></i>
                    </button>` : ''}` : ''}
                </div>
            </div>

            <!-- Grid Layout -->
            <div class="mgmt-grid" id="mgmtGrid">

                <!-- Widget 1: משמרת נוכחית -->
                <div class="mgmt-widget mgmt-widget-shift">
                    <div class="mgmt-widget-header mgmt-header-shift">
                        <i class="fas fa-users"></i>
                        <h2>משמרת נוכחית</h2>
                        <span class="mgmt-shift-badge" id="mgmtShiftBadge">
                            טוען...
                        </span>
                    </div>
                    <div class="mgmt-widget-body" id="mgmtShiftContent">
                        <div class="mgmt-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                    </div>
                </div>

                <!-- Widget 2: סיכומי משמרת אחרונים -->
                <div class="mgmt-widget mgmt-widget-summary">
                    <div class="mgmt-widget-header mgmt-header-summary">
                        <i class="fas fa-clipboard-list"></i>
                        <h2>סיכומי משמרת אחרונים</h2>
                        <nav class="mgmt-summary-navigation"
                             id="mgmtSummaryNavigation"
                             aria-label="ניווט בסיכומי משמרת">
                        </nav>
                    </div>
                    <div class="mgmt-widget-body" id="mgmtSummaryContent">
                        <div class="mgmt-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                    </div>
                </div>

                <!-- Widget 3: שינויים -->
                <div class="mgmt-widget mgmt-widget-changes">
                    <div class="mgmt-widget-header mgmt-header-changes">
                        <i class="fas fa-calendar-check"></i>
                        <h2>שינויים אתמול והיום</h2>
                        <a href="https://nocportal.menora.co.il/dashboards?dashboard=changes"
                        target="_blank"
                        class="mgmt-changes-calendar-link"
                        title="פתח לוח שנה שינויים">
                            <i class="fas fa-external-link-alt"></i>
                            לוח שנה
                        </a>
                    </div>
                    <div class="mgmt-widget-body" id="mgmtChangesContent">
                        <div class="mgmt-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                    </div>
                </div>

                <!-- Widget 4: תקלות מערכתיות -->
                <div class="mgmt-widget mgmt-widget-incidents">
                    <div class="mgmt-widget-header mgmt-header-incidents">
                        <i class="fas fa-exclamation-triangle"></i>
                        <h2>תקלות מערכתיות</h2>
                        ${this._canAddIncident() ? `
                        <button class="mgmt-add-btn"
                                onclick="managementDashboard.openIncidentModal()">
                            <i class="fas fa-plus"></i> הוסף תקלה
                        </button>` : ''}
                    </div>
                    <div class="mgmt-widget-body" id="mgmtIncidentsContent">
                        <div class="mgmt-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                    </div>
                </div>

                <!-- Widget 5: צ'אט / הודעות -->
                <div class="mgmt-widget mgmt-widget-chat">
                    <div class="mgmt-widget-header mgmt-header-chat">
                        <i class="fas fa-comments"></i>
                        <h2>הודעות מוקד / NOC</h2>
                        <button class="mgmt-expand-btn"
                                onclick="managementDashboard.openChatModal()"
                                title="הגדל לתצוגה מלאה"
                                aria-label="פתח צ'אט במסך מלא">
                            <i class="fas fa-expand-alt"></i>
                        </button>
                    </div>
                    <div class="mgmt-chat-body" id="mgmtChatContent">
                        <div class="mgmt-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                    </div>
                    <div class="mgmt-chat-input-area">
                        <textarea id="mgmtChatInput"
                                class="mgmt-chat-input mgmt-chat-textarea"
                                placeholder="הקלד הודעה... (Enter לשליחה, Shift+Enter לשורה חדשה)"
                                rows="1"
                                onkeydown="managementDashboard
                                    ._handleChatKey(event,'widget')"
                        ></textarea>
                        <button class="mgmt-chat-send-btn"
                                onclick="managementDashboard
                                    .sendChatMessage('widget')">
                            <i class="fas fa-paper-plane"></i>
                        </button>
                    </div>
                </div>

            </div>
        </div>

        <!-- Incident Modal -->
        <div id="mgmtIncidentModal"
             class="mgmt-modal-overlay"
             style="display:none;">
        </div>

        <!-- [חדש] Permissions Modal -->
        <div id="mgmtPermissionsModal"
             class="mgmt-modal-overlay"
             style="display:none;"
             onclick="managementDashboard
                 ._handlePermissionsOverlayClick(event)">
        </div>

        <!-- Chat Modal -->
        <div id="mgmtChatModal"
             class="mgmt-modal-overlay mgmt-chat-modal-overlay"
             style="display:none;"
             onclick="managementDashboard
                 ._handleChatModalOverlayClick(event)">
            <div class="mgmt-modal-box mgmt-chat-modal-box"
                 onclick="event.stopPropagation()">

                <div class="mgmt-modal-header">
                    <h3>
                        <i class="fas fa-comments"></i>
                        הודעות מוקד / NOC
                    </h3>
                    <button type="button"
                            class="mgmt-modal-close"
                            onclick="managementDashboard.closeChatModal()"
                            aria-label="סגור">✕</button>
                </div>

                <div class="mgmt-chat-body mgmt-chat-modal-body"
                     id="mgmtChatModalContent">
                    <div class="mgmt-loading">
                        <i class="fas fa-spinner fa-spin"></i>
                    </div>
                </div>

                <div class="mgmt-chat-input-area">
                    <textarea id="mgmtChatModalInput"
                            class="mgmt-chat-input mgmt-chat-textarea"
                            placeholder="הקלד הודעה... (Enter לשליחה, Shift+Enter לשורה חדשה)"
                            rows="1"
                            onkeydown="managementDashboard
                                ._handleChatKey(event,'modal')"
                    ></textarea>
                    <button class="mgmt-chat-send-btn"
                            onclick="managementDashboard
                                .sendChatMessage('modal')">
                        <i class="fas fa-paper-plane"></i>
                    </button>
                </div>
            </div>
        </div>
        `;
    }

    // ══════════════════════════════════════════════════════
    // [חדש] חיפוש גלובלי
    // ══════════════════════════════════════════════════════

    _initSearch() {
        const input = document.getElementById('mgmtGlobalSearch');
        if (!input) return;

        input.addEventListener('input', () => {
            const val = input.value.trim();
            const clearBtn = document.getElementById('mgmtSearchClear');
            if (clearBtn) clearBtn.style.display = val ? 'flex' : 'none';

            clearTimeout(this._searchDebounceTimer);
            this._searchDebounceTimer = setTimeout(() => {
                this._runSearch(val);
            }, 280);
        });

        // סגור תוצאות בלחיצה מחוץ לאזור
        document.addEventListener('click', (e) => {
            const wrapper = document.querySelector('.mgmt-search-wrapper');
            const results = document.getElementById('mgmtSearchResults');
            if (!wrapper?.contains(e.target) &&
                !results?.contains(e.target)) {
                this._hideSearchResults();
            }
        });
    }

    _clearSearch() {
        const input = document.getElementById('mgmtGlobalSearch');
        if (input) input.value = '';
        const clearBtn = document.getElementById('mgmtSearchClear');
        if (clearBtn) clearBtn.style.display = 'none';
        this._hideSearchResults();
    }

    _hideSearchResults() {
        const results = document.getElementById('mgmtSearchResults');
        if (results) results.style.display = 'none';
    }

    _runSearch(query) {
        const resultsEl = document.getElementById('mgmtSearchResults');
        if (!resultsEl) return;

        if (!query || query.length < 2) {
            resultsEl.style.display = 'none';
            return;
        }

        const q = query.toLowerCase();
        const hits = [];

        // ── חיפוש בתקלות ────────────────────────────────
        this.incidents.forEach(inc => {
            const text = [
                inc.number, inc.title, inc.customer,
                inc.systemName, inc.assignmentGroup,
                inc.responsible, inc.details,
                inc.resolution, inc.notes,
                inc.status
            ].filter(Boolean).join(' ').toLowerCase();

            if (text.includes(q)) {
                hits.push({
                    type:    'incident',
                    icon:    'fa-exclamation-triangle',
                    label:   'תקלה',
                    title:   `${inc.number || ''} · ${inc.title || ''}`,
                    snippet: this._searchSnippet(text, q),
                    action:  `managementDashboard
                        ._scrollToIncident('${inc.id}')`
                });
            }
        });

        // ── חיפוש בהודעות צ'אט ──────────────────────────
        this.chatMessages.forEach(msg => {
            const text = [
                msg.content, msg.author, msg.team
            ].filter(Boolean).join(' ').toLowerCase();

            if (text.includes(q)) {
                hits.push({
                    type:    'chat',
                    icon:    'fa-comment',
                    label:   'הודעה',
                    title:   `${msg.author || ''} (${msg.team || ''})`,
                    snippet: this._searchSnippet(msg.content || '', q),
                    action:  `managementDashboard
                        ._scrollToChat('${msg.id}')`
                });
            }
        });

        // ── חיפוש בסיכומי משמרת ─────────────────────────
        this.shiftSummaries.forEach((sum, idx) => {
            const text = [
                sum.title, sum.incidents, sum.openAlerts,
                sum.specialActions, sum.generalInfo, sum.openItems
            ].filter(Boolean).join(' ').toLowerCase();

            if (text.includes(q)) {
                hits.push({
                    type:    'summary',
                    icon:    'fa-clipboard-list',
                    label:   'סיכום משמרת',
                    title:   sum.title || '',
                    snippet: this._searchSnippet(text, q),
                    action:  `managementDashboard._jumpToSummary(${idx})`
                });
            }
        });

        // ── חיפוש בשינויים ──────────────────────────────
        if (this._changesCache) {
            [...(this._changesCache.yesterday || []),
             ...(this._changesCache.today     || [])]
                .forEach(c => {
                    const text = [
                        c.number, c.name, c.status
                    ].filter(Boolean).join(' ').toLowerCase();

                    if (text.includes(q)) {
                        hits.push({
                            type:    'change',
                            icon:    'fa-calendar-check',
                            label:   'שינוי',
                            title:   `${c.number || ''} · ${c.name || ''}`,
                            snippet: this._mapStatus(c.status),
                            action:  null
                        });
                    }
                });
        }

        // ── הצג תוצאות ──────────────────────────────────
        if (!hits.length) {
            resultsEl.innerHTML = `
            <div class="mgmt-search-no-results">
                <i class="fas fa-search"></i>
                לא נמצאו תוצאות עבור "<strong>${this._esc(query)}</strong>"
            </div>`;
        } else {
            resultsEl.innerHTML = `
            <div class="mgmt-search-hits-header">
                נמצאו ${hits.length} תוצאות
                <button class="mgmt-search-close-btn"
                        onclick="managementDashboard._clearSearch()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="mgmt-search-hits">
            ${hits.map(h => `
                <div class="mgmt-search-hit"
                     ${h.action
                         ? `onclick="${h.action};
                            managementDashboard._clearSearch()"`
                         : ''}>
                    <span class="mgmt-search-hit-type">
                        <i class="fas ${h.icon}"></i>
                        ${h.label}
                    </span>
                    <span class="mgmt-search-hit-title">
                        ${this._highlight(h.title, query)}
                    </span>
                    <span class="mgmt-search-hit-snippet">
                        ${this._highlight(h.snippet, query)}
                    </span>
                </div>`).join('')}
            </div>`;
        }

        resultsEl.style.display = 'block';
    }

    // קטע טקסט סביב המילה שנמצאה
    _searchSnippet(text, query) {
        const idx = text.toLowerCase().indexOf(query.toLowerCase());
        if (idx < 0) return text.slice(0, 80);
        const start = Math.max(0, idx - 30);
        const end   = Math.min(text.length, idx + query.length + 50);
        return (start > 0 ? '...' : '') +
               text.slice(start, end) +
               (end < text.length ? '...' : '');
    }

    // הדגשת המילה שנמצאה
    _highlight(text, query) {
        if (!text || !query) return this._esc(text || '');
        const escaped  = this._esc(text);
        const escapedQ = this._esc(query);
        const regex    = new RegExp(
            `(${escapedQ.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')})`,
            'gi');
        return escaped.replace(regex,
            '<mark class="mgmt-search-mark">$1</mark>');
    }

    // גלול לתקלה ספציפית
    _scrollToIncident(id) {
        const el = document.querySelector(
            `[data-id="${id}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('mgmt-highlight-flash');
        setTimeout(() =>
            el.classList.remove('mgmt-highlight-flash'), 1800);
    }

    // גלול להודעת צ'אט
    _scrollToChat(id) {
        const el = document.querySelector(
            `.mgmt-chat-message[data-id="${id}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('mgmt-highlight-flash');
        setTimeout(() =>
            el.classList.remove('mgmt-highlight-flash'), 1800);
    }

    // קפוץ לסיכום ספציפי
    _jumpToSummary(index) {
        this.currentSummaryIndex = index;
        this._renderSelectedSummary();
        document.getElementById('mgmtSummaryContent')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    // ══════════════════════════════════════════════════════
    // [חדש] ניהול הרשאות צוותים (Admin בלבד)
    // ══════════════════════════════════════════════════════

    async openPermissionsModal() {
        const modal = document.getElementById('mgmtPermissionsModal');
        if (!modal) return;

        modal.innerHTML = `
        <div class="mgmt-modal-box"
             onclick="event.stopPropagation()">
            <div class="mgmt-modal-header">
                <h3>
                    <i class="fas fa-users-cog"></i>
                    ניהול הרשאות צוותים
                </h3>
                <button type="button"
                        class="mgmt-modal-close"
                        onclick="managementDashboard
                            .closePermissionsModal()"
                        aria-label="סגור">✕</button>
            </div>
            <div class="mgmt-modal-body" id="mgmtPermissionsBody">
                <div class="mgmt-loading">
                    <i class="fas fa-spinner fa-spin"></i>
                </div>
            </div>
        </div>`;

        modal.style.display = 'flex';
        await this._loadPermissionsContent();
    }

    async _loadPermissionsContent() {
        const body = document.getElementById('mgmtPermissionsBody');
        if (!body) return;

        try {
            const permsRes = await fetch('/Management/GetTeamPermissions')
                .then(r => r.ok ? r.json() : { permissions: [] })
                .catch(()  =>              ({ permissions: [] }));

            const perms = permsRes.permissions ?? permsRes ?? [];

            // ── אם allUsers ריק מסיבה כלשהי, נסה לטעון שוב ──
            if (!this.allUsers?.length) {
                await this._loadAllUsers();
            }

            const users = this.allUsers;

            // מסנן יוזרים שאינם NOC/Admin (כי אלו אוטומטיים)
            const editableUsers = users.filter(
                u => u.role !== 'Admin' && u.role !== 'NOC');

            body.innerHTML = `
            <!-- הסבר -->
            <div class="mgmt-perm-info">
                <i class="fas fa-info-circle"></i>
                משתמשים עם תפקיד <strong>NOC</strong> או
                <strong>Admin</strong> משויכים אוטומטית לצוות NOC
                ומקבלים הרשאות עריכה.
            </div>

            <!-- הוספת שיוך חדש -->
            <div class="mgmt-perm-add-form">
                <h4><i class="fas fa-user-plus"></i> שייך משתמש לצוות</h4>
                <div class="mgmt-perm-form-row">
                    <div class="mgmt-perm-user-search-wrapper">
                        <input type="text"
                            id="mgmtPermUserSearch"
                            class="mgmt-input mgmt-perm-select"
                            placeholder="חפש משתמש..."
                            autocomplete="off"
                            dir="rtl"
                            oninput="managementDashboard
                                ._filterPermUsers(this.value)">
                        <input type="hidden" id="mgmtPermUserSelect">
                        <div id="mgmtPermUserDropdown"
                            class="mgmt-perm-user-dropdown"
                            style="display:none;">
                        </div>
                    </div>
                    <select id="mgmtPermTeamSelect"
                            class="mgmt-input mgmt-perm-select">
                        <option value="NOC">NOC</option>
                        <option value="מוקד">מוקד</option>
                    </select>
                    <button class="mgmt-btn mgmt-btn-primary"
                            onclick="managementDashboard
                                ._saveUserTeam()">
                        <i class="fas fa-save"></i> שמור
                    </button>
                </div>
            </div>

            <!-- טבלת שיוכים קיימים -->
            <div class="mgmt-perm-table-wrapper">
                <h4>
                    <i class="fas fa-list"></i>
                    שיוכים קיימים
                </h4>
                ${perms.length ? `
                <table class="mgmt-perm-table">
                    <thead>
                        <tr>
                            <th>משתמש</th>
                            <th>צוות</th>
                            <th>עודכן ע"י</th>
                            <th>תאריך</th>
                            <th>פעולות</th>
                        </tr>
                    </thead>
                    <tbody>
                    ${perms.map(p => `
                        <tr>
                            <td>${this._esc(p.username)}</td>
                            <td>
                                <span class="mgmt-team-pill
                                    team-${this._getTeamClass(p.team)}">
                                    ${this._esc(p.team)}
                                </span>
                            </td>
                            <td>${this._esc(p.updatedBy || '')}</td>
                            <td>
                                ${p.updatedAt
                                    ? new Date(p.updatedAt)
                                        .toLocaleDateString('he-IL')
                                    : ''}
                            </td>
                            <td>
                                <button class="mgmt-icon-btn
                                               mgmt-delete-btn"
                                        onclick="managementDashboard
                                            ._removeUserTeam(
                                            '${this._esc(p.username)}')"
                                        aria-label="הסר שיוך">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>` : `
                <p class="mgmt-no-data">אין שיוכים מוגדרים</p>`}
            </div>`;

        } catch (err) {
            body.innerHTML = `
            <p class="mgmt-error">שגיאה בטעינת נתוני הרשאות</p>`;
        }
    }

    _filterPermUsers(query) {
        const dropdown = document.getElementById(
            'mgmtPermUserDropdown');
        if (!dropdown) return;

        const editableUsers = this.allUsers.filter(
            u => u.role !== 'Admin' && u.role !== 'NOC');

        const q = query.toLowerCase().trim();
        const filtered = q
            ? editableUsers.filter(u =>
                (u.displayName || u.username || '')
                    .toLowerCase().includes(q) ||
                (u.username || '').toLowerCase().includes(q))
            : editableUsers;

        if (!filtered.length || !q) {
            dropdown.style.display = 'none';
            return;
        }

        dropdown.innerHTML = filtered.map(u => `
            <div class="mgmt-perm-user-option"
                onclick="managementDashboard
                    ._selectPermUser(
                    '${this._esc(u.username)}',
                    '${this._esc(u.displayName || u.username)}')">
                <i class="fas fa-user"></i>
                ${this._esc(u.displayName || u.username)}
                <span class="mgmt-perm-user-role">
                    ${this._esc(u.role || '')}
                </span>
            </div>`).join('');

        dropdown.style.display = 'block';
    }

    _selectPermUser(username, displayName) {
        const searchInput = document.getElementById(
            'mgmtPermUserSearch');
        const hiddenInput = document.getElementById(
            'mgmtPermUserSelect');
        const dropdown = document.getElementById(
            'mgmtPermUserDropdown');

        if (searchInput) searchInput.value = displayName;
        if (hiddenInput) hiddenInput.value = username;
        if (dropdown)   dropdown.style.display = 'none';
    }

    async _saveUserTeam() {
        const username = document.getElementById(
            'mgmtPermUserSelect')?.value;  // hidden input
        const team = document.getElementById(
            'mgmtPermTeamSelect')?.value;

        if (!username) {
            alert('יש לבחור משתמש');
            return;
        }

        try {
            const res = await fetch('/Management/SetUserTeam', {
                method:  'POST',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify({ username, team })
            });
            const data = await res.json();
            if (data.success) {
                await this._loadPermissionsContent();
            } else {
                alert(data.error || 'שגיאה בשמירה');
            }
        } catch (err) {
            alert('שגיאה בשמירה');
        }
    }

    async _removeUserTeam(username) {
        if (!confirm(`האם להסיר את השיוך של ${username}?`)) return;
        try {
            const res = await fetch(
                `/Management/RemoveUserTeam?username=${
                    encodeURIComponent(username)}`,
                { method: 'DELETE' }
            );
            const data = await res.json();
            if (data.success) {
                await this._loadPermissionsContent();
            } else {
                alert(data.error || 'שגיאה בהסרה');
            }
        } catch (err) {
            alert('שגיאה בהסרה');
        }
    }

    closePermissionsModal() {
        const modal = document.getElementById('mgmtPermissionsModal');
        if (modal) modal.style.display = 'none';
    }

    _handlePermissionsOverlayClick(event) {
        if (event.target === event.currentTarget) {
            this.closePermissionsModal();
        }
    }

    // ══════════════════════════════════════════════════════
    // טעינת כל הנתונים במקביל
    // ══════════════════════════════════════════════════════

    async loadAllData() {
        await Promise.allSettled([
            this.loadCurrentShift(),
            this.loadLatestShiftSummary(),
            this.loadTodayChanges(),
            this.loadIncidents(),
            this.loadChatMessages()
        ]);

        const el = document.getElementById('mgmtLastUpdated');
        if (el) {
            el.textContent =
                `עודכן: ${new Date().toLocaleTimeString('he-IL')}`;
        }
    }

    // ── 1. משמרת נוכחית ──────────────────────────────────────
    async loadCurrentShift() {
        try {
            const response = await fetch('/Shifts/GetShiftsTable');
            const data     = await response.json();
            if (data.error) throw new Error(data.error);

            const shiftInfo = this._getCurrentShiftInfo();
            const badge     = document.getElementById('mgmtShiftBadge');

            if (badge) {
                const icons = {
                    'בוקר':'fa-sun','צהריים':'fa-cloud-sun','לילה':'fa-moon'
                };
                const icon = icons[shiftInfo.name] || 'fa-clock';
                badge.innerHTML = `
                    <i class="fas ${icon}"></i>
                    <span>משמרת ${this._esc(shiftInfo.name)}</span>`;
                badge.className =
                    `mgmt-shift-badge shift-${shiftInfo.name}`;
            }

            this._renderCurrentShift(data);
        } catch (err) {
            console.error('Error loading shift:', err);
            const el = document.getElementById('mgmtShiftContent');
            if (el) el.innerHTML =
                '<p class="mgmt-error">שגיאה בטעינת נתוני משמרת</p>';
        }
    }

    _getCurrentShiftInfo() {
        const hour = new Date().getHours();
        if (hour >= 7  && hour < 15)
            return { name:'בוקר',   class:'morning'   };
        if (hour >= 15 && hour < 23)
            return { name:'צהריים', class:'afternoon' };
        return { name:'לילה', class:'night' };
    }

    _renderCurrentShift(data) {
        const el = document.getElementById('mgmtShiftContent');
        if (!el) return;

        const now     = new Date();
        const hour    = now.getHours();
        const names   = ['בוקר','צהריים','לילה'];
        const current = hour >= 7 && hour < 15 ? 0
                      : hour >= 15 && hour < 23 ? 1 : 2;
        const start   = new Date(now);
        start.setHours([7,15,23][current], 0, 0, 0);
        if (current === 2 && hour < 7)
            start.setDate(start.getDate() - 1);

        const shifts = [
            { label:'משמרת קודמת', index:(current+2)%3,
              offset:-8, type:'previous' },
            { label:'עובדים כרגע', index:current,
              offset: 0, type:'current'  },
            { label:'משמרת הבאה',  index:(current+1)%3,
              offset: 8, type:'next'     }
        ];
        const days = [
            'ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'
        ];

        el.innerHTML = `
        <div class="mgmt-shift-timeline">
        ${shifts.map(shift => {
            const date  = new Date(
                start.getTime() + shift.offset * 3600000);
            const day   = days[date.getDay()];
            const col   = data.dayHeaders?.findIndex(
                d => String(d).trim() === day) ?? -1;
            const group = data.rows?.find(
                r => r.shiftName === names[shift.index]);
            const employees = col < 0 ? []
                : (group?.rows || [])
                    .map(row => row[col + 1])
                    .filter(v => v && String(v).trim() !== '-');

            const shiftIcons = {
                'בוקר':'fa-sun','צהריים':'fa-cloud-sun','לילה':'fa-moon'
            };
            const shiftName = names[shift.index];
            const shiftIcon = shiftIcons[shiftName] || 'fa-clock';

            return `
            <section class="mgmt-shift-group ${shift.type}
                shift-color-${['morning','afternoon','night'][shift.index]}">
                <div class="mgmt-shift-group-header">
                    <strong>
                        <i class="fas ${shiftIcon}
                                   mgmt-shift-icon"></i>
                        ${shift.label} : ${shiftName}
                    </strong>
                </div>
                <div class="mgmt-shift-employees">
                ${employees.length
                    ? employees.map(value => {
                        const emp = String(value).trim();
                        return `
                        <div class="mgmt-employee-card">
                            <div class="mgmt-employee-avatar">
                                ${this._esc(emp.charAt(0))}
                            </div>
                            <span class="mgmt-employee-name">
                                ${this._esc(emp)}
                            </span>
                        </div>`;
                    }).join('')
                    : '<p class="mgmt-no-data">אין נתונים למשמרת</p>'
                }
                </div>
            </section>`;
        }).join('')}
        </div>`;
    }

    // ── 2. סיכום משמרת ───────────────────────────────────────
    async loadLatestShiftSummary() {
        try {
            const response = await fetch(
                '/Messages/GetMessages?category=סיכומי משמרת&limit=3');
            if (!response.ok)
                throw new Error('HTTP ' + response.status);
            const messages = await response.json();

            this.shiftSummaries = (Array.isArray(messages)
                ? messages : [])
                .filter(m => m.category === 'סיכומי משמרת')
                .sort((a,b) => new Date(b.date) - new Date(a.date));

            if (this.currentSummaryKey !== null) {
                const found = this.shiftSummaries.findIndex(
                    m => this._summaryKey(m) === this.currentSummaryKey);
                this.currentSummaryIndex = found >= 0 ? found : 0;
            } else {
                this.currentSummaryIndex = 0;
            }

            this._renderSelectedSummary();
        } catch (err) {
            console.error('Error loading shift summary:', err);
            const el = document.getElementById('mgmtSummaryContent');
            if (el) el.innerHTML =
                '<p class="mgmt-error">שגיאה בטעינת סיכומי משמרת</p>';
        }
    }

    _summaryKey(m) {
        return String(m.id ?? `${m.date}|${m.title}`);
    }

    changeSummary(delta) {
        const index = this.currentSummaryIndex + delta;
        if (index < 0 || index >= this.shiftSummaries.length) return;
        this.currentSummaryIndex = index;
        this._renderSelectedSummary();
    }

    backToTodaySummary() {
        this.currentSummaryIndex = 0;
        this._renderSelectedSummary();
    }

    _renderSelectedSummary() {
        const el         = document.getElementById('mgmtSummaryContent');
        const navigation = document.getElementById('mgmtSummaryNavigation');
        if (!el) return;

        const total = this.shiftSummaries.length;
        if (!total) {
            this.currentSummaryKey = null;
            el.innerHTML =
                '<p class="mgmt-no-data">אין סיכומי משמרת</p>';
            if (navigation) navigation.innerHTML = '';
            return;
        }

        this.currentSummaryIndex =
            Math.min(this.currentSummaryIndex, total - 1);
        
        const item = this.shiftSummaries[this.currentSummaryIndex];
        this.currentSummaryKey = this._summaryKey(item);

        // הצג 2 סיכומים - הנוכחי והבא (ישן יותר)
        const secondIndex = this.currentSummaryIndex + 1;
        const secondItem  = secondIndex < total
            ? this.shiftSummaries[secondIndex]
            : null;

        if (navigation) {
            navigation.innerHTML = `
            <button type="button"
                    onclick="managementDashboard.changeSummary(1)"
                    ${this.currentSummaryIndex >= total - 1
                        ? 'disabled' : ''}
                    aria-label="סיכומים ישנים יותר">❮</button>
            <span>${this.currentSummaryIndex + 1}–${
                Math.min(this.currentSummaryIndex + 2, total)
            } מתוך ${total}</span>
            <button type="button"
                    onclick="managementDashboard.changeSummary(-1)"
                    ${this.currentSummaryIndex === 0
                        ? 'disabled' : ''}
                    aria-label="סיכומים חדשים יותר">❯</button>
            <button type="button"
                    class="mgmt-summary-today-btn"
                    onclick="managementDashboard.backToTodaySummary()"
                    ${this.currentSummaryIndex === 0
                        ? 'disabled' : ''}>
                חזור להיום
            </button>`;
        }

        el.innerHTML =
            this._renderShiftSummaryCompact(item, 0) +
            (secondItem
                ? `<div class="mgmt-summary-divider"></div>` +
                this._renderShiftSummaryCompact(secondItem, 1)
                : '');
    }

    _renderShiftSummaryCompact(message, idx = 0) {
        const sections = [
            { field:'incidents',      label:'תקלות',
            icon:'fa-exclamation-triangle' },
            { field:'openAlerts',     label:'התראות פתוחות מהמשמרת',
            icon:'fa-bell' },
            { field:'specialActions', label:'פעולות מיוחדות',
            icon:'fa-tasks' },
            { field:'openItems',      label:'דברים פתוחים',
            icon:'fa-clipboard-list' }
        ];

        const borderColor = idx === 0 ? '#a78bfa'
                          : idx === 1 ? '#60a5fa' : '#34d399';

        return `
        <div class="mgmt-summary-compact"
             style="border-right:3px solid ${borderColor};
                    padding-right:10px; margin-bottom:14px;
                    ${idx > 0 ? 'opacity:0.85;' : ''}">
            <div class="mgmt-summary-title">
                <span style="margin-right:8px;">
                    ${this._esc(message.title || '')}
                </span>
            </div>
            <div style="font-size:0.72rem;color:#888;
                        margin-bottom:6px;">
                ${this._timeAgo(message.date)}
            </div>
            ${sections.map(s => message[s.field] ? `
            <div class="mgmt-summary-section">
                <div class="mgmt-summary-section-header">
                    <i class="fas ${s.icon}"></i>
                    <strong>${s.label}</strong>
                </div>
                <div class="mgmt-summary-section-body">
                    ${this._formatSummaryText(message[s.field])}
                </div>
            </div>` : '').join('')}
        </div>`;
    }

    _formatSummaryText(text) {
        if (!text) return '';
        const stripped = text.replace(/<[^>]+>/g, ' ').trim();
        return `<p>${this._esc(stripped)}</p>`;
    }

    // ── 3. שינויים ───────────────────────────────────────────
    async loadTodayChanges() {
        try {
            const today     = new Date();
            const yesterday = new Date(today);
            yesterday.setDate(yesterday.getDate() - 1);

            const fmt = d =>
                `${d.getFullYear()}-` +
                `${String(d.getMonth()+1).padStart(2,'0')}-` +
                `${String(d.getDate()).padStart(2,'0')}`;

            const fmtDMY = d =>
                `${String(d.getDate()).padStart(2,'0')}/` +
                `${String(d.getMonth()+1).padStart(2,'0')}/` +
                `${d.getFullYear()}`;

            const [resYesterday, resToday] = await Promise.allSettled([
                fetch(`/Changes/GetChangesByMonth?month=${
                    yesterday.getMonth()+1}&year=${
                    yesterday.getFullYear()}`),
                fetch(`/Changes/GetChangesByMonth?month=${
                    today.getMonth()+1}&year=${
                    today.getFullYear()}`)
            ]);

            const yesterdayData = resYesterday.status === 'fulfilled'
                ? await resYesterday.value.json() : { changes: [] };
            const todayData = resToday.status === 'fulfilled'
                ? await resToday.value.json() : { changes: [] };

            const isoToday     = fmt(today);
            const isoYesterday = fmt(yesterday);
            const dmyToday     = fmtDMY(today);
            const dmyYesterday = fmtDMY(yesterday);

            const filterByDate = (changes, isoDate, dmyDate) =>
                (changes || []).filter(c => {
                    const fields = [
                        c.plannedStartTime, c.actualStartTime,
                        c.date, c.startDate
                    ].filter(Boolean);
                    return fields.some(f => {
                        const s = String(f).trim();
                        if (s.startsWith(isoDate)) return true;
                        if (s.startsWith(dmyDate)) return true;
                        if (s.includes(isoDate))   return true;
                        return false;
                    });
                });

            const yesterdayChanges = filterByDate(
                yesterdayData.changes, isoYesterday, dmyYesterday);
            const todayChanges = filterByDate(
                todayData.changes, isoToday, dmyToday);

            // [חדש] שמור cache לחיפוש
            this._changesCache = {
                yesterday: yesterdayChanges,
                today:     todayChanges
            };

            this._renderChanges(yesterdayChanges, todayChanges);
        } catch (err) {
            console.error('Error loading changes:', err);
        }
    }

    _renderChanges(yesterday, today) {
        const el = document.getElementById('mgmtChangesContent');
        if (!el) return;

        const renderList = (changes, label) => `
        <div class="mgmt-changes-group">
            <div class="mgmt-changes-group-label">
                <i class="fas fa-calendar-day"></i> ${label}
                <span class="mgmt-changes-count">
                    ${changes.length}
                </span>
            </div>
            ${changes.length > 0
                ? `<div class="mgmt-changes-list">
                    ${changes.map(c => `
                    <div class="mgmt-change-item">
                        <a class="mgmt-change-number"
                           href="${c.link || '#'}"
                           target="_blank"
                           title="פתח קישור לשינוי">
                            ${this._esc(c.number || '')}
                        </a>
                        <span class="mgmt-change-name">
                            ${this._esc(c.name || '')}
                        </span>
                        <span class="mgmt-change-status">
                            ${this._mapStatus(c.status)}
                        </span>
                    </div>`).join('')}
                   </div>`
                : '<p class="mgmt-no-data">אין שינויים</p>'
            }
        </div>`;

        el.innerHTML =
            renderList(yesterday, 'אתמול') +
            renderList(today, 'היום');
    }

    _mapStatus(status) {
        const map = {
            'Scheduled':                 'אושר',
            'Completed':                 'בוצע',
            'Closed':                    'בוצע',
            'Implementation In Progress':'בביצוע'
        };
        return map[status] || status || '';
    }

    // ── 4. תקלות מערכתיות ────────────────────────────────────
    async loadIncidents() {
        try {
            const response = await fetch('/Management/GetIncidents');
            const data     = await response.json();
            this.incidents = data.incidents || [];
            this._renderIncidents();
        } catch (err) {
            console.error('Error loading incidents:', err);
            this.incidents = [];
            this._renderIncidents();
        }
    }

    _incidentFields() {
        // [שינוי 5] הוסר createdAt מהרשימה – לא עריך
        return [
            ['number',          'מספר'],
            ['title',           'כותרת'],
            ['customer',        'לקוח'],
            ['impact',          'השפעה'],
            ['urgency',         'דחיפות'],
            ['priority',        'עדיפות'],
            ['status',          'סטטוס'],
            ['systemName',      'מערכת / שירות'],
            ['assignmentGroup', 'צוות מטפל'],
            ['responsible',     'גורם מטפל']
        ];
    }

    _incidentDate(value) {
        if (!value) return '';
        const date = new Date(value);
        return Number.isNaN(date.getTime())
            ? '' : date.toLocaleString('he-IL');
    }

    _renderIncidents() {
        const el = document.getElementById('mgmtIncidentsContent');
        if (!el) return;

        // הפרד פעילות ופתורות
        const activeIncidents = this.incidents.filter(
            i => i.status !== 'resolved');
        const resolvedIncidents = this.incidents.filter(
            i => i.status === 'resolved');

        if (!activeIncidents.length && !resolvedIncidents.length) {
            el.innerHTML =
                '<p class="mgmt-no-data">אין תקלות להצגה</p>';
            return;
        }

        const archiveSection = resolvedIncidents.length ? `
            <button class="mgmt-archive-open-btn"
                    onclick="managementDashboard.openArchiveModal()">
                <i class="fas fa-archive"></i>
                ארכיון תקלות שנפתרו
                <span class="mgmt-incidents-archive-count">
                    ${resolvedIncidents.length}
                </span>
            </button>` : '';

        el.innerHTML = `
        <div class="mgmt-incidents-list">
            ${activeIncidents.length
                ? this._renderIncidentCards(activeIncidents)
                : '<p class="mgmt-no-data">אין תקלות פעילות</p>'}
            ${archiveSection}
        </div>`;
    }

    openArchiveModal() {
        const resolvedIncidents = this.incidents.filter(
            i => i.status === 'resolved');
        const modal = document.getElementById('mgmtIncidentModal');
        if (!modal) return;

        modal.innerHTML = `
        <div class="mgmt-modal-box"
            onclick="event.stopPropagation()">
            <div class="mgmt-modal-header">
                <h3>
                    <i class="fas fa-archive"></i>
                    ארכיון תקלות שנפתרו
                    (${resolvedIncidents.length})
                </h3>
                <button type="button"
                        class="mgmt-modal-close"
                        onclick="managementDashboard.closeIncidentModal()"
                        aria-label="סגור">✕</button>
            </div>
            <div class="mgmt-modal-body">
                ${resolvedIncidents.length
                    ? this._renderIncidentCards(resolvedIncidents)
                    : '<p class="mgmt-no-data">אין תקלות בארכיון</p>'}
            </div>
        </div>`;

        modal.style.display = 'flex';
    }

    openIncidentViewModal(incidentId) {
        const inc = this.incidents.find(i => i.id === incidentId);
        if (!inc) return;

        const modal = document.getElementById('mgmtIncidentModal');
        if (!modal) return;

        modal.innerHTML = `
        <div class="mgmt-modal-box"
            onclick="event.stopPropagation()">
            <div class="mgmt-modal-header">
                <h3>
                    <i class="fas fa-exclamation-triangle"></i>
                    ${this._esc(inc.number || '')} ·
                    ${this._esc(inc.title || '')}
                </h3>
                <button type="button"
                        class="mgmt-modal-close"
                        onclick="managementDashboard
                            .closeIncidentModal()"
                        aria-label="סגור">✕</button>
            </div>

            <div class="mgmt-modal-body">

                <!-- שורת סטטוס מהיר -->
                <div class="mgmt-incident-view-tags">
                    <span class="mgmt-incident-tag
                                tag-status-${inc.status || 'open'}">
                        ${this._esc(inc.status || 'open')}
                    </span>
                    <span class="mgmt-incident-tag tag-impact">
                        <i class="fas fa-bolt"></i>
                        ${this._esc(inc.impact || '')}
                    </span>
                    <span class="mgmt-incident-tag tag-group">
                        <i class="fas fa-users"></i>
                        ${this._esc(inc.assignmentGroup || '')}
                    </span>
                </div>

                <!-- כל השדות -->
                <div class="mgmt-incident-view-grid">
                    <div class="mgmt-incident-view-row">
                        <strong>נוצר:</strong>
                        <span>
                            ${this._esc(
                                this._incidentDate(inc.createdAt))}
                        </span>
                    </div>
                    <div class="mgmt-incident-view-row">
                        <strong>נוצר ע"י:</strong>
                        <span>
                            ${this._getDisplayName(inc.createdBy || '')}
                        </span>
                    </div>

                    ${this._incidentFields().map(([key, label]) => `
                    <div class="mgmt-incident-view-row">
                        <strong>${label}:</strong>
                        <span>${this._esc(inc[key] || '-')}</span>
                    </div>`).join('')}
                </div>

                ${inc.details ? `
                <div class="mgmt-incident-view-section">
                    <div class="mgmt-incident-view-section-title">
                        <i class="fas fa-align-left"></i>
                        פירוט התקלה
                    </div>
                    <div class="mgmt-incident-details">
                        ${this._esc(inc.details)}
                    </div>
                </div>` : ''}

                ${inc.resolution ? `
                <div class="mgmt-incident-view-section">
                    <div class="mgmt-incident-view-section-title">
                        <i class="fas fa-check-circle"
                        style="color:#22c55e;"></i>
                        פתרון
                    </div>
                    <div class="mgmt-incident-resolution">
                        ${this._esc(inc.resolution)}
                    </div>
                </div>` : ''}

                ${inc.notes ? `
                <div class="mgmt-incident-view-section">
                    <div class="mgmt-incident-view-section-title">
                        <i class="fas fa-sticky-note"></i>
                        הערות
                    </div>
                    <div class="mgmt-incident-notes">
                        ${this._esc(inc.notes)}
                    </div>
                </div>` : ''}
            </div>

            <div class="mgmt-modal-footer">
                ${this._canEdit() ? `
                <button class="mgmt-btn mgmt-btn-primary"
                        onclick="managementDashboard
                            .closeIncidentModal();
                                managementDashboard
                            .openIncidentModal(
                            '${this._esc(inc.id)}')">
                    <i class="fas fa-edit"></i> ערוך
                </button>` : ''}
                <button class="mgmt-btn mgmt-btn-secondary"
                        onclick="managementDashboard
                            .closeIncidentModal()">
                    סגור
                </button>
            </div>
        </div>`;

        modal.style.display = 'flex';
    }

    toggleIncidentExpand(incidentId) {
        const body = document.getElementById(
            `incExpand_${incidentId}`);
        if (!body) return;

        const isOpen = body.style.display !== 'none';
        body.style.display = isOpen ? 'none' : 'block';

        // עדכן סגנון הקלף
        const card = document.querySelector(
            `[data-id="${incidentId}"]`);
        if (card) {
            card.classList.toggle('mgmt-incident-expanded', !isOpen);
        }
    }

    _renderIncidentCards(incidents) {
        return incidents.map(inc => `
        <article class="mgmt-incident-card status-${
            ['open','in_progress','resolved'].includes(inc.status)
                ? inc.status : 'open'}"
                data-id="${this._esc(inc.id)}"
                ondblclick="managementDashboard
                    .openIncidentViewModal('${this._esc(inc.id)}')">

            <div class="mgmt-incident-header"
                onclick="managementDashboard
                    .toggleIncidentExpand('${this._esc(inc.id)}')">

                <!-- עמודה שמאל: כותרת + סטטוס + השפעה + צוות -->
                <span class="mgmt-incident-heading">
                    <span class="mgmt-incident-status-dot"></span>
                    ${this._esc(inc.number || '')} ·
                    ${this._esc(inc.title)}
                </span>

                <!-- עמודה ימין: תגיות מידע מהיר -->
                <div class="mgmt-incident-quick-info">
                    <span class="mgmt-incident-tag
                                tag-status-${inc.status || 'open'}">
                        ${this._esc(inc.status || 'open')}
                    </span>
                    <span class="mgmt-incident-tag tag-impact">
                        <i class="fas fa-bolt"></i>
                        ${this._esc(inc.impact || '')}
                    </span>
                    <span class="mgmt-incident-tag tag-group">
                        <i class="fas fa-users"></i>
                        ${this._esc(inc.assignmentGroup || '')}
                    </span>
                </div>

                <!-- כפתורי עריכה / מחיקה -->
                <div class="mgmt-incident-actions">
                    ${this._canEdit() ? `
                    <button type="button"
                            class="mgmt-icon-btn mgmt-edit-btn"
                            onclick="event.stopPropagation();
                                    managementDashboard
                                        .openIncidentModal(
                                        '${this._esc(inc.id)}')"
                            aria-label="עריכת תקלה">
                        <i class="fas fa-edit"></i>
                    </button>
                    <button type="button"
                            class="mgmt-icon-btn mgmt-delete-btn"
                            onclick="event.stopPropagation();
                                    managementDashboard
                                        .deleteIncident(
                                        '${this._esc(inc.id)}')"
                            aria-label="מחיקת תקלה">
                        <i class="fas fa-trash"></i>
                    </button>
                    ` : ''}
                </div>
            </div>

            <!-- אזור מתרחב - נסתר כברירת מחדל -->
            <div class="mgmt-incident-expand-body"
                id="incExpand_${this._esc(inc.id)}"
                style="display:none;">

                <div class="mgmt-incident-fields">
                    <!-- תאריך יצירה - קריאה בלבד -->
                    <div>
                        <strong>נוצר:</strong>
                        ${this._esc(this._incidentDate(inc.createdAt))}
                    </div>
                    <div>
                        <strong>נוצר ע"י:</strong>
                        ${this._getDisplayName(inc.createdBy || '')}
                    </div>

                    ${this._incidentFields().map(([key, label]) => `
                    <div>
                        <strong>${label}:</strong>
                        ${this._esc(inc[key] || '-')}
                    </div>`).join('')}
                </div>

                ${inc.details ? `
                <div class="mgmt-incident-details">
                    ${this._esc(inc.details)}
                </div>` : ''}

                ${inc.resolution ? `
                <div class="mgmt-incident-resolution">
                    <i class="fas fa-check-circle"></i>
                    פתרון: ${this._esc(inc.resolution)}
                </div>` : ''}

                ${inc.notes ? `
                <div class="mgmt-incident-notes">
                    ${this._esc(inc.notes)}
                </div>` : ''}
            </div>

        </article>`).join('');
}

    openIncidentModal(incidentId = null) {
        const modal    = document.getElementById('mgmtIncidentModal');
        if (!modal) return;
        const incident = incidentId
            ? this.incidents.find(i => i.id === incidentId) : null;

        // [שינוי 5] _incidentFields לא כולל createdAt
        const fields = this._incidentFields().map(([key,label]) => {
            const value = incident?.[key] || '';
            return `
            <div class="mgmt-form-group">
                <label for="incident_${key}">${label}</label>
                <input class="mgmt-input"
                       id="incident_${key}"
                       type="text"
                       value="${this._esc(value)}">
            </div>`;
        }).join('');

        const extra = [
            ['details',    'פירוט התקלה'],
            ['resolution', 'פתרון'],
            ['notes',      'הערות']
        ].map(([key,label]) => `
            <div class="mgmt-form-group">
                <label for="incident_${key}">${label}</label>
                <textarea class="mgmt-input mgmt-textarea"
                          id="incident_${key}"
                >${this._esc(incident?.[key] || '')}</textarea>
            </div>`).join('');

        modal.innerHTML = `
        <div class="mgmt-modal-box"
             onclick="event.stopPropagation()">
            <div class="mgmt-modal-header">
                <h3>${incident ? 'עריכת תקלה' : 'הוספת תקלה'}</h3>
                <button type="button"
                        class="mgmt-modal-close"
                        onclick="managementDashboard
                            .closeIncidentModal()"
                        aria-label="סגור">✕</button>
            </div>
            <form id="mgmtIncidentForm"
                  onsubmit="event.preventDefault();
                            managementDashboard.saveIncident()">
                <div class="mgmt-modal-body">
                    <input type="hidden"
                           id="incidentId"
                           value="${this._esc(incident?.id || '')}">
                    ${fields}
                    ${extra}
                </div>
                <div class="mgmt-modal-footer">
                    <button type="submit"
                            class="mgmt-btn mgmt-btn-primary">
                        שמור
                    </button>
                    <button type="button"
                            class="mgmt-btn mgmt-btn-secondary"
                            onclick="managementDashboard
                                .closeIncidentModal()">
                        ביטול
                    </button>
                </div>
            </form>
        </div>`;

        modal.style.display = 'flex';
    }

    closeIncidentModal() {
        const modal = document.getElementById('mgmtIncidentModal');
        if (modal) modal.style.display = 'none';
    }

    async saveIncident() {
        const id      = document.getElementById('incidentId')
                            ?.value || null;
        const payload = { id };

        // [שינוי 5] createdAt לא נשלח מהקלאיינט
        for (const [key, label] of this._incidentFields()) {
            const input = document.getElementById(`incident_${key}`);
            const value = input?.value.trim() || '';
            if (!value) {
                alert(`יש להזין ${label}`);
                input?.focus();
                return;
            }
            payload[key] = value;
        }

        for (const key of ['details','resolution','notes']) {
            payload[key] = document
                .getElementById(`incident_${key}`)
                ?.value.trim() || '';
        }

        try {
            const response = await fetch(
                id ? '/Management/UpdateIncident'
                   : '/Management/AddIncident',
                {
                    method:  id ? 'PUT' : 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body:    JSON.stringify(payload)
                }
            );
            const result = await response.json();
            if (!response.ok || !result.success)
                throw new Error(result.error || 'שגיאה בשמירה');
            this.closeIncidentModal();
            await this.loadIncidents();
        } catch (err) {
            alert(err.message || 'שגיאה בשמירה');
        }
    }

    async deleteIncident(incidentId) {
        if (!confirm('האם למחוק תקלה זו?')) return;
        try {
            const response = await fetch(
                `/Management/DeleteIncident?id=${incidentId}`,
                { method: 'DELETE' }
            );
            const result = await response.json();
            if (result.success) {
                await this.loadIncidents();
            } else {
                alert(result.error || 'שגיאה במחיקה');
            }
        } catch (err) {
            console.error('Error deleting incident:', err);
        }
    }

    // ── 5. צ'אט ───────────────────────────────────────────────
    async loadChatMessages() {
        try {
            const response = await fetch('/Management/GetChatMessages');
            const data     = await response.json();
            this.chatMessages = data.messages || [];

            // [חדש] הצג מידע על סה"כ הודעות אם יש יותר מ-200
            if (data.total && data.total > this.chatMessages.length) {
                this._chatTotalMessages = data.total;
            }

            this._renderChatMessages();
        } catch (err) {
            console.error('Error loading chat:', err);
            this.chatMessages = [];
            this._renderChatMessages();
        }
    }

    _renderChatMessages() {
        const widgetEl = document.getElementById('mgmtChatContent');
        const modalEl  = document.getElementById('mgmtChatModalContent');
        const html     = this._buildChatMessagesHtml();

        if (widgetEl) {
            widgetEl.innerHTML = html;
            widgetEl.scrollTop = widgetEl.scrollHeight;
        }
        if (modalEl) {
            modalEl.innerHTML = html;
            modalEl.scrollTop = modalEl.scrollHeight;
        }
    }

    _buildChatMessagesHtml() {
        const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
        const now = Date.now();

        // הפרד להודעות רגילות וארכיון
        const recentMessages = this.chatMessages.filter(
            m => (now - new Date(m.createdAt).getTime()) < ONE_WEEK_MS
        );
        const archiveMessages = this.chatMessages.filter(
            m => (now - new Date(m.createdAt).getTime()) >= ONE_WEEK_MS
        );

        const bannerHtml = this._chatTotalMessages &&
            this._chatTotalMessages > this.chatMessages.length
            ? `<div class="mgmt-chat-history-banner">
                <i class="fas fa-history"></i>
                מוצגות ${this.chatMessages.length} מתוך
                ${this._chatTotalMessages} הודעות
            </div>`
            : '';

        // ארכיון - ניתן להרחיב/כווץ
        const archiveHtml = archiveMessages.length ? `
            <details class="mgmt-chat-archive">
                <summary class="mgmt-chat-archive-summary">
                    <i class="fas fa-archive"></i>
                    ארכיון הודעות ישנות
                    <span class="mgmt-chat-archive-count">
                        ${archiveMessages.length}
                    </span>
                </summary>
                <div class="mgmt-chat-archive-body">
                    ${this._renderMessageList(archiveMessages)}
                </div>
            </details>` : '';

        if (!recentMessages.length && !archiveMessages.length) {
            return bannerHtml +
                '<p class="mgmt-no-data">אין הודעות עדיין</p>';
        }

        return bannerHtml +
            archiveHtml +
            this._renderMessageList(recentMessages);
    }

    _renderMessageList(messages) {
        const currentUser =
            this.currentUser?.displayName ||
            this.currentUser?.username || '';

        return messages.map(msg => {
            const isOwn = msg.author === currentUser ||
                        msg.author === this.currentUser?.username;

            const canEditDelete = this._canEditChatMessage(msg);

            const editorDisplay = msg.isEdited && msg.editedBy
                ? this._getDisplayName(msg.editedBy)
                : '';

            return `
            <div class="mgmt-chat-message
                        ${isOwn ? 'own-message' : ''}
                        team-${this._getTeamClass(msg.team)}"
                data-id="${msg.id}">
                <div class="mgmt-chat-message-header">
                    <span class="mgmt-chat-author">
                        <i class="fas fa-user-circle"></i>
                        ${this._esc(msg.author || '')}
                    </span>

                    ${msg.isEdited ? `
                    <span class="mgmt-chat-edited-inline"
                        title="${editorDisplay
                            ? `נערך ע&quot;י ${this._esc(editorDisplay)}`
                            : 'נערך'}">
                        <i class="fas fa-pencil-alt"></i>
                        ${editorDisplay
                            ? `נערך ע"י ${this._esc(editorDisplay)}`
                            : 'נערך'}
                    </span>` : ''}

                    <span class="mgmt-chat-team-badge
                                team-${this._getTeamClass(msg.team)}">
                        ${this._esc(msg.team || '')}
                    </span>
                    <span class="mgmt-chat-time">
                        ${this._timeAgo(msg.createdAt)}
                    </span>
                    ${canEditDelete ? `
                    <div class="mgmt-chat-actions">
                        <button class="mgmt-icon-btn"
                                onclick="managementDashboard
                                    .editChatMessage('${msg.id}')"
                                aria-label="עריכת הודעה">
                            <i class="fas fa-edit"></i>
                        </button>
                        <button class="mgmt-icon-btn mgmt-delete-btn"
                                onclick="managementDashboard
                                    .deleteChatMessage('${msg.id}')"
                                aria-label="מחיקת הודעה">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>` : ''}
                </div>
                <div class="mgmt-chat-message-body"
                    id="msgBody_${msg.id}">
                    ${this._escWithBreaks(msg.content || '')}
                </div>
            </div>`;
        }).join('');
    }

    // [חדש שינוי 4] בדוק אם המשתמש יכול לערוך/למחוק הודעה
    _canEditChatMessage(msg) {
        const role = this.currentUser?.role || '';
        if (role === 'Admin') return true;

        // בדוק אם אותו צוות
        const myTeam = this.myTeam;
        if (!myTeam) return false;

        return msg.team === myTeam;
    }

    async sendChatMessage(source = 'widget') {
        const inputId = source === 'modal'
            ? 'mgmtChatModalInput'
            : 'mgmtChatInput';

        const input   = document.getElementById(inputId);
        const content = input?.value.trim();
        if (!content) return;

        const author = this.currentUser?.displayName ||
                       this.currentUser?.username || 'אנונימי';

        // [שינוי 3] הצוות מגיע מהשרת – לא שולחים team מהקלאיינט
        try {
            const response = await fetch('/Management/AddChatMessage', {
                method:  'POST',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify({ content, author })
            });
            const result = await response.json();
            if (result.success) {
                if (input) {
                    input.value        = '';
                    input.style.height = 'auto';
                }
                // עדכן myTeam מהתגובה אם השרת החזיר אותו
                if (result.message?.team) {
                    this.myTeam = result.message.team;
                }
                await this.loadChatMessages();
            }
        } catch (err) {
            console.error('Error sending message:', err);
        }
    }

    _handleChatKey(event, source) {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            this.sendChatMessage(source);
        }
    }

    async editChatMessage(messageId) {
        ['mgmtChatContent', 'mgmtChatModalContent'].forEach(cId => {
            const container = document.getElementById(cId);
            if (!container) return;
            const bodyEl = container.querySelector(
                `#msgBody_${messageId}`);
            if (!bodyEl) return;

            const currentText = bodyEl.textContent.trim();
            bodyEl.innerHTML = `
            <div class="mgmt-chat-edit-area">
                <textarea class="mgmt-input mgmt-chat-edit-input"
                          id="editInput_${messageId}_${cId}"
                >${this._esc(currentText)}</textarea>
                <div class="mgmt-chat-edit-actions">
                    <button class="mgmt-btn mgmt-btn-primary
                                   mgmt-btn-sm"
                            onclick="managementDashboard
                                .saveEditedMessage(
                                    '${messageId}','${cId}')">
                        <i class="fas fa-save"></i> שמור
                    </button>
                    <button class="mgmt-btn mgmt-btn-secondary
                                   mgmt-btn-sm"
                            onclick="managementDashboard
                                .loadChatMessages()">
                        ביטול
                    </button>
                </div>
            </div>`;
        });
    }

    async saveEditedMessage(messageId, containerId) {
        const inputId    = `editInput_${messageId}_${containerId}`;
        const input      = document.getElementById(inputId);
        const newContent = input?.value.trim();
        if (!newContent) return;

        try {
            const response = await fetch(
                '/Management/UpdateChatMessage', {
                method:  'PUT',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify({
                    id:      messageId,
                    content: newContent,
                    author:  this.currentUser?.username || ''
                })
            });
            const result = await response.json();
            if (result.success) {
                await this.loadChatMessages();
            } else {
                alert(result.error || 'שגיאה בעריכה');
            }
        } catch (err) {
            console.error('Error editing message:', err);
        }
    }

    async deleteChatMessage(messageId) {
        if (!confirm('האם למחוק הודעה זו?')) return;
        try {
            const response = await fetch(
                `/Management/DeleteChatMessage?id=${messageId}`,
                { method: 'DELETE' }
            );
            const result = await response.json();
            if (result.success) {
                await this.loadChatMessages();
            } else {
                alert(result.error || 'שגיאה במחיקה');
            }
        } catch (err) {
            console.error('Error deleting message:', err);
        }
    }

    // ── מודל צ'אט מלא ────────────────────────────────────────
    openChatModal() {
        const modal = document.getElementById('mgmtChatModal');
        if (!modal) return;

        this.chatModalOpen  = true;
        modal.style.display = 'flex';

        const modalEl = document.getElementById('mgmtChatModalContent');
        if (modalEl) {
            modalEl.innerHTML = this._buildChatMessagesHtml();
            requestAnimationFrame(() => {
                modalEl.scrollTop = modalEl.scrollHeight;
            });
        }

        requestAnimationFrame(() => {
            const modalInput =
                document.getElementById('mgmtChatModalInput');
            if (modalInput) {
                modalInput.focus();
                if (!modalInput._autoResizeAttached) {
                    modalInput.addEventListener('input', () => {
                        modalInput.style.height = 'auto';
                        modalInput.style.height =
                            Math.min(modalInput.scrollHeight, 120) + 'px';
                    });
                    modalInput._autoResizeAttached = true;
                                    }
            }
        });
    }

    closeChatModal() {
        const modal = document.getElementById('mgmtChatModal');
        if (modal) modal.style.display = 'none';
        this.chatModalOpen = false;
    }

    _handleChatModalOverlayClick(event) {
        if (event.target === event.currentTarget) {
            this.closeChatModal();
        }
    }

    _initChatTextareaAutoResize() {
        ['mgmtChatInput', 'mgmtChatModalInput'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('input', () => {
                el.style.height = 'auto';
                el.style.height =
                    Math.min(el.scrollHeight, 120) + 'px';
            });
        });
    }

    // ── Auto Refresh ──────────────────────────────────────────
    startAutoRefresh() {
        this.stopAutoRefresh();
        this.refreshInterval = setInterval(() => {
            this.loadAllData();
        }, this.AUTO_REFRESH_MS);
    }

    stopAutoRefresh() {
        if (this.refreshInterval) {
            clearInterval(this.refreshInterval);
            this.refreshInterval = null;
        }
    }

    // ── פונקציות עזר ─────────────────────────────────────────
    _canEdit() {
        let role = this.currentUser?.role
        if(role == 'Dashboard'){
            role=this.currentUser?.role || ''
        }
        return role === 'Admin' || role === 'NOC';
    }

    _canAddIncident() {
        const role = this.currentUser?.role || '';
        // Admin, NOC ומוקד יכולים להוסיף תקלה
        if (role === 'Admin' || role === 'NOC') return true;

        // בדוק אם המשתמש שייך לצוות מוקד
        if (this.myTeam === 'מוקד') return true;

        return false;
    }

    _getUserTeam() {
        return this.myTeam || 'Dashboard';
    }

    async _loadAllUsers() {
        try {
            const res  = await fetch('/Auth/GetAllUsers?scope=datacenter');
            const data = await res.json();
            // תמיכה במבנים שונים של תגובה
            this.allUsers = data.users ?? data ?? [];
        } catch {
            this.allUsers = [];
        }
    }

    _getDisplayName(username) {
        if (!username) return '';
        if(this.allUsers.success) {// חפש ברשימת המשתמשים שנטענה
            const user = this.allUsers?.find(
                u => u.username === username
            );
            return user?.displayName || username;
        }
        this.loadCurrentUser();
        return this.currentUser.displayName
    }

    async loadCurrentUser() {
        try {
            // *** נסה קודם מ-sessionStorage ***
            const cached = sessionStorage.getItem('currentUser');
            if (cached) {
                return JSON.parse(cached);
            }

            const response = await fetch('/Auth/Me', {
                credentials: 'include'
            });
            if (response.ok) {
                sessionStorage.setItem(
                    'currentUser',
                    JSON.stringify(this.currentUser)
                );
                return await response.json();
            }
        } catch (err) {
            console.warn('Could not load current user:', err);
            return null;
        }
    }

    _getTeamClass(team) {
        if (!team) return 'default';
        if (team.includes('NOC')) return 'noc';
        return 'moked';
    }

    _timeAgo(dateStr) {
        if (!dateStr) return '';
        const diff = Date.now() - new Date(dateStr).getTime();
        const mins = Math.floor(diff / 60000);
        if (mins < 1)  return 'עכשיו';
        if (mins < 60) return `לפני ${mins} דקות`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24)  return `לפני ${hrs} שעות`;
        return new Date(dateStr).toLocaleDateString('he-IL');
    }

    _esc(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g,  '&amp;')
            .replace(/</g,  '&lt;')
            .replace(/>/g,  '&gt;')
            .replace(/"/g,  '&quot;')
            .replace(/'/g,  '&#39;');
    }

    _escWithBreaks(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g,  '&amp;')
            .replace(/</g,  '&lt;')
            .replace(/>/g,  '&gt;')
            .replace(/"/g,  '&quot;')
            .replace(/'/g,  '&#39;')
            .replace(/\n/g, '<br>');
    }

    // ── CSS ───────────────────────────────────────────────────
    addStyles() {
        if (document.getElementById('mgmtDashboardStyles')) return;

        const style = document.createElement('style');
        style.id = 'mgmtDashboardStyles';
        style.textContent = `

        /* ══ CSS Variables ══════════════════════════════════════ */
        :root {
            --mgmt-bg:           #f0f2f8;
            --mgmt-card:         #ffffff;
            --mgmt-card-header:  linear-gradient(135deg,#f8f9ff,#ffffff);
            --mgmt-border:       #e2e8f0;
            --mgmt-text:         #1e293b;
            --mgmt-text-sec:     #64748b;
            --mgmt-heading:      #320F5B;
            --mgmt-accent:       #667eea;
            --mgmt-shadow:       rgba(0,0,0,0.08);
            --mgmt-input-bg:     #f8f9fa;
            --mgmt-input-border: #d1d5db;
            --mgmt-hover:        rgba(102,126,234,0.06);
            --mgmt-incident-open:   rgba(239,68,68,0.08);
            --mgmt-incident-border: #ef4444;
            --mgmt-chat-own:    rgba(102,126,234,0.08);
            --mgmt-chat-noc:    #667eea;
            --mgmt-chat-moked:  #f59e0b;
            --mgmt-no-data:     #94a3b8;
            --mgmt-badge-bg:    rgba(102,126,234,0.12);
            --mgmt-badge-txt:   #667eea;
            --mgmt-scroll:      #cbd5e1;
            --mgmt-search-bg:   #ffffff;
            --mgmt-mark-bg:     rgba(255,220,0,0.45);
            --mgmt-mark-color:  #1e293b;
        }

        [data-theme="dark"] {
            --mgmt-bg:           #0f0f1a;
            --mgmt-card:         #1a1a2e;
            --mgmt-card-header:  linear-gradient(135deg,#1e1e35,#1a1a2e);
            --mgmt-border:       #2d2d4e;
            --mgmt-text:         #e0e0e0;
            --mgmt-text-sec:     #9ca3af;
            --mgmt-heading:      #c9b8ff;
            --mgmt-accent:       #a78bfa;
            --mgmt-shadow:       rgba(0,0,0,0.4);
            --mgmt-input-bg:     #1e1e30;
            --mgmt-input-border: #3d3d5c;
            --mgmt-hover:        rgba(167,139,250,0.08);
            --mgmt-incident-open:   rgba(239,68,68,0.1);
            --mgmt-incident-border: #f87171;
            --mgmt-chat-own:    rgba(167,139,250,0.1);
            --mgmt-chat-noc:    #60a5fa;
            --mgmt-chat-moked:  #fbbf24;
            --mgmt-no-data:     #4b5563;
            --mgmt-badge-bg:    rgba(167,139,250,0.15);
            --mgmt-badge-txt:   #a78bfa;
            --mgmt-scroll:      #374151;
            --mgmt-search-bg:   #1a1a2e;
            --mgmt-mark-bg:     rgba(255,210,0,0.3);
            --mgmt-mark-color:  #f0f0f0;
        }

        /* ══ Layout ══════════════════════════════════════════════ */
        .mgmt-dashboard {
            padding: 16px;
            height: calc(100vh - 62px);
            overflow-y: auto;
            box-sizing: border-box;
            background: var(--mgmt-bg);
            color: var(--mgmt-text);
            direction: rtl;
            font-family: Arial, sans-serif;
            transition: background 0.3s, color 0.3s;
        }
        .mgmt-dashboard::-webkit-scrollbar { width: 8px; }
        .mgmt-dashboard::-webkit-scrollbar-track {
            background: var(--mgmt-bg); }
        .mgmt-dashboard::-webkit-scrollbar-thumb {
            background: var(--mgmt-scroll); border-radius: 4px; }

        /* ══ Header ══════════════════════════════════════════════ */
        .mgmt-header {
            display: flex;
            align-items: center;
            gap: 10px;
            margin-bottom: 16px;
            padding: 10px 16px;
            background: var(--mgmt-card);
            border: 1px solid var(--mgmt-border);
            border-radius: 12px;
            box-shadow: 0 2px 8px var(--mgmt-shadow);
            flex-wrap: wrap;
            transition: background 0.3s, border-color 0.3s;
        }

        .mgmt-title {
            margin: 0;
            font-size: 1.3rem;
            font-weight: 700;
            color: var(--mgmt-heading);
            display: flex;
            align-items: center;
            gap: 8px;
            flex-shrink: 0;
            transition: color 0.3s;
        }
        .mgmt-title i { color: var(--mgmt-accent); }

        .mgmt-last-updated {
            font-size: 0.78rem;
            color: var(--mgmt-text-sec);
            white-space: nowrap;
            transition: color 0.3s;
        }

        .mgmt-refresh-btn {
            background: var(--mgmt-badge-bg);
            border: 1px solid var(--mgmt-border);
            color: var(--mgmt-badge-txt);
            border-radius: 8px;
            padding: 7px 12px;
            cursor: pointer;
            transition: all 0.2s;
            font-size: 0.9rem;
            flex-shrink: 0;
        }
        .mgmt-refresh-btn:hover {
            background: var(--mgmt-accent);
            color: #fff;
            border-color: var(--mgmt-accent);
            transform: translateY(-1px);
        }

        /* ══ [חדש] כפתור הרשאות ══════════════════════════════════ */
        .mgmt-permissions-btn {
            background: var(--mgmt-badge-bg);
            border: 1px solid var(--mgmt-border);
            color: var(--mgmt-badge-txt);
            border-radius: 8px;
            padding: 7px 12px;
            cursor: pointer;
            transition: all 0.2s;
            font-size: 0.9rem;
            flex-shrink: 0;
        }
        .mgmt-permissions-btn:hover {
            background: var(--mgmt-accent);
            color: #fff;
            border-color: var(--mgmt-accent);
            transform: translateY(-1px);
        }

        /* ══ [חדש] שדה חיפוש גלובלי ═════════════════════════════ */
        .mgmt-search-wrapper {
            position: relative;
            flex: 1;
            min-width: 200px;
            max-width: 420px;
        }

        .mgmt-search-icon {
            position: absolute;
            right: 11px;
            top: 50%;
            transform: translateY(-50%);
            color: var(--mgmt-text-sec);
            font-size: 0.85rem;
            pointer-events: none;
        }

        .mgmt-search-input {
            width: 100%;
            box-sizing: border-box;
            padding: 8px 34px 8px 34px;
            background: var(--mgmt-input-bg);
            border: 1.5px solid var(--mgmt-input-border);
            border-radius: 20px;
            color: var(--mgmt-text);
            font-size: 0.88rem;
            outline: none;
            transition: all 0.2s;
            direction: rtl;
            font-family: inherit;
        }
        .mgmt-search-input:focus {
            border-color: var(--mgmt-accent);
            box-shadow: 0 0 0 3px rgba(102,126,234,0.14);
            background: var(--mgmt-card);
        }
        .mgmt-search-input::placeholder {
            color: var(--mgmt-text-sec);
        }

        .mgmt-search-clear {
            position: absolute;
            left: 8px;
            top: 50%;
            transform: translateY(-50%);
            background: none;
            border: none;
            color: var(--mgmt-text-sec);
            cursor: pointer;
            padding: 4px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 0.78rem;
            transition: color 0.2s;
        }
        .mgmt-search-clear:hover { color: #ef4444; }

        /* ══ [חדש] תיבת תוצאות חיפוש ════════════════════════════ */
        .mgmt-search-results {
            position: absolute;
            top: calc(100% + 4px);
            right: 0;
            left: 0;
            z-index: 9500;
            background: var(--mgmt-search-bg);
            border: 1px solid var(--mgmt-border);
            border-radius: 12px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.18);
            max-height: 420px;
            overflow-y: auto;
            animation: mgmtFadeIn 0.15s ease;
            scrollbar-width: thin;
            scrollbar-color: var(--mgmt-scroll) transparent;
        }
        .mgmt-search-results::-webkit-scrollbar { width: 5px; }
        .mgmt-search-results::-webkit-scrollbar-thumb {
            background: var(--mgmt-scroll); border-radius: 3px; }

        /* כדי שה-results יהיה מחוץ לתמונה של ה-header */
        .mgmt-header { position: relative; }

        @keyframes mgmtFadeIn {
            from { opacity: 0; transform: translateY(-6px); }
            to   { opacity: 1; transform: translateY(0); }
        }

        .mgmt-search-hits-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 10px 14px 8px;
            font-size: 0.78rem;
            font-weight: 700;
            color: var(--mgmt-text-sec);
            border-bottom: 1px solid var(--mgmt-border);
        }

        .mgmt-search-close-btn {
            background: none;
            border: none;
            cursor: pointer;
            color: var(--mgmt-text-sec);
            font-size: 0.82rem;
            padding: 2px 6px;
            border-radius: 4px;
            transition: color 0.2s;
        }
        .mgmt-search-close-btn:hover { color: #ef4444; }

        .mgmt-search-hits {
            display: flex;
            flex-direction: column;
        }

        .mgmt-search-hit {
            display: grid;
            grid-template-columns: 80px 1fr;
            grid-template-rows: auto auto;
            gap: 2px 10px;
            padding: 10px 14px;
            border-bottom: 1px solid var(--mgmt-border);
            cursor: pointer;
            transition: background 0.15s;
        }
        .mgmt-search-hit:last-child { border-bottom: none; }
        .mgmt-search-hit:hover {
            background: var(--mgmt-hover);
        }

        .mgmt-search-hit-type {
            grid-row: 1 / 3;
            grid-column: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 4px;
            font-size: 0.7rem;
            font-weight: 700;
            color: var(--mgmt-accent);
            background: var(--mgmt-badge-bg);
            border-radius: 8px;
            padding: 6px 4px;
            text-align: center;
        }
        .mgmt-search-hit-type i { font-size: 1rem; }

        .mgmt-search-hit-title {
            grid-column: 2;
            font-size: 0.84rem;
            font-weight: 700;
            color: var(--mgmt-text);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .mgmt-search-hit-snippet {
            grid-column: 2;
            font-size: 0.76rem;
            color: var(--mgmt-text-sec);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .mgmt-search-no-results {
            padding: 20px;
            text-align: center;
            color: var(--mgmt-text-sec);
            font-size: 0.85rem;
        }
        .mgmt-search-no-results i {
            display: block;
            font-size: 1.5rem;
            margin-bottom: 8px;
            color: var(--mgmt-border);
        }

        /* ══ [חדש] הדגשת חיפוש ══════════════════════════════════ */
        mark.mgmt-search-mark {
            background: var(--mgmt-mark-bg);
            color: var(--mgmt-mark-color);
            border-radius: 2px;
            padding: 0 1px;
        }

        /* ══ [חדש] Flash highlight ═══════════════════════════════ */
        @keyframes mgmtFlash {
            0%,100% { box-shadow: none; }
            30%      { box-shadow: 0 0 0 3px var(--mgmt-accent); }
        }
        .mgmt-highlight-flash {
            animation: mgmtFlash 1.8s ease;
        }

        /* ══ Grid ════════════════════════════════════════════════ */
        .mgmt-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            grid-template-rows: 1fr 2fr;
            gap: 16px;
            height: calc(100% - 80px);
        }

        /* ══ Widgets ═════════════════════════════════════════════ */
        .mgmt-widget {
            background: var(--mgmt-card);
            border: 1px solid var(--mgmt-border);
            border-radius: 14px;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            min-height: 0;
            box-shadow: 0 4px 16px var(--mgmt-shadow);
            transition: background 0.3s, border-color 0.3s,
                        box-shadow 0.3s;
        }

        .mgmt-widget-header {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 13px 16px;
            background: var(--mgmt-card-header);
            border-bottom: 2px solid var(--mgmt-border);
            flex-shrink: 0;
            transition: background 0.3s, border-color 0.3s;
        }
        .mgmt-widget-header h2 {
            margin: 0;
            font-size: 0.95rem;
            font-weight: 700;
            color: var(--mgmt-heading);
            flex: 1;
            transition: color 0.3s;
        }
        .mgmt-widget-header i {
            color: var(--mgmt-accent);
            font-size: 1.05rem;
        }

        .mgmt-widget-body {
            padding: 12px;
            overflow-y: auto;
            flex: 1;
            min-height: 0;
            scrollbar-width: thin;
            scrollbar-color: var(--mgmt-scroll) transparent;
        }
        .mgmt-widget-body::-webkit-scrollbar { width: 5px; }
        .mgmt-widget-body::-webkit-scrollbar-thumb {
            background: var(--mgmt-scroll); border-radius: 3px; }

        /* Widget positions */
        .mgmt-widget-shift     { grid-column:1; grid-row:1;
                                  max-height:220px; }
        .mgmt-widget-summary   { grid-column:2; grid-row:1/3;
                                  max-height:756px; }
        .mgmt-widget-changes   { grid-column:3; grid-row:1;
                                  min-height:330px; }
        .mgmt-widget-incidents { grid-column:3; grid-row:2;
                                  height:410px; }
        .mgmt-widget-chat {
            grid-column: 1;
            grid-row: 2;
            display: flex;
            flex-direction: column;
            height: 527px;
            position: relative;
            bottom: 22%;
        }
        .mgmt-widget-shift .mgmt-widget-body { overflow-y: auto; }
        .mgmt-widget-chat .mgmt-chat-body {
            flex: 1; max-height: none;
            min-height: 0; height: 100%;
        }

        /* ══ כפתור הגדלה ═════════════════════════════════════════ */
        .mgmt-expand-btn {
            display: flex; align-items: center;
            justify-content: center;
            width: 30px; height: 30px;
            background: var(--mgmt-badge-bg);
            border: 1px solid var(--mgmt-border);
            border-radius: 7px;
            color: var(--mgmt-badge-txt);
            cursor: pointer; font-size: 0.82rem;
            transition: all 0.2s; flex-shrink: 0;
        }
        .mgmt-expand-btn:hover {
            background: var(--mgmt-accent); color: #fff;
            border-color: var(--mgmt-accent);
            transform: translateY(-1px);
            box-shadow: 0 3px 8px rgba(102,126,234,0.3);
        }

        /* ══ מודל צ'אט מלא ════════════════════════════════════════ */
        .mgmt-chat-modal-overlay {
            align-items: center;
            justify-content: center;
        }
        .mgmt-chat-modal-box {
            width: 92%; max-width: 820px;
            height: 85vh; max-height: 85vh;
            display: flex; flex-direction: column;
            overflow: hidden; border-radius: 16px;
            background: var(--mgmt-card);
            border: 1px solid var(--mgmt-border);
            box-shadow: 0 24px 64px rgba(0,0,0,0.35);
            animation: mgmtModalIn 0.22s ease;
            transition: background 0.3s, border-color 0.3s;
        }
        .mgmt-chat-modal-body {
            flex: 1; min-height: 0; overflow-y: auto;
            padding: 14px 16px;
            display: flex; flex-direction: column; gap: 10px;
            scrollbar-width: thin;
            scrollbar-color: var(--mgmt-scroll) transparent;
        }
        .mgmt-chat-modal-body::-webkit-scrollbar { width: 6px; }
        .mgmt-chat-modal-body::-webkit-scrollbar-thumb {
            background: var(--mgmt-scroll); border-radius: 3px; }
        .mgmt-chat-modal-box .mgmt-chat-input-area {
            border-top: 1px solid var(--mgmt-border);
            padding: 12px 16px; gap: 10px; flex-shrink: 0;
        }

        /* ══ Shift Badge ═════════════════════════════════════════ */
        .mgmt-shift-badge {
            font-size: 0.72rem; font-weight: 700;
            padding: 3px 10px; border-radius: 20px;
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-badge-txt);
            border: 1px solid var(--mgmt-border);
            transition: background 0.3s, color 0.3s;
        }

        /* ══ Employees ═══════════════════════════════════════════ */
        .mgmt-shift-employees {
            display: flex; flex-wrap: wrap; gap: 10px; padding: 4px;
        }
        .mgmt-employee-card {
            display: flex; flex-direction: column;
            align-items: center; gap: 6px; padding: 10px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 10px; min-width: 70px;
            cursor: default; transition: all 0.2s;
        }
        .mgmt-employee-card:hover {
            background: var(--mgmt-badge-bg);
            border-color: var(--mgmt-accent);
            transform: translateY(-2px);
        }
        .mgmt-employee-avatar {
            width: 20px; height: 20px; border-radius: 50%;
            background: linear-gradient(135deg,#7c3aed,#a78bfa);
            color: white; font-size: 0.9rem; font-weight: 700;
            display: flex; align-items: center;
            justify-content: center;
            box-shadow: 0 2px 8px rgba(124,58,237,0.3);
        }
        .mgmt-employee-name {
            font-size: 0.8rem; color: var(--mgmt-text);
            text-align: center; font-weight: 500;
            transition: color 0.3s;
        }

        /* ══ Summary ═════════════════════════════════════════════ */
        .mgmt-summary-compact {
            display: flex; flex-direction: column; gap: 8px;
        }
        .mgmt-summary-title {
            font-weight: 700; color: var(--mgmt-heading);
            font-size: 0.88rem; padding-bottom: 8px;
            border-bottom: 1px solid var(--mgmt-border);
            margin-bottom: 4px;
            transition: color 0.3s, border-color 0.3s;
        }
        .mgmt-summary-section {
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 8px; padding: 9px 12px;
            transition: background 0.3s, border-color 0.3s;
        }
        .mgmt-summary-section-header {
            display: flex; align-items: center; gap: 7px;
            font-weight: 600; color: var(--mgmt-accent);
            font-size: 0.83rem; margin-bottom: 5px;
        }
        .mgmt-summary-section-body {
            font-size: 0.8rem; color: var(--mgmt-text); 
            line-height: 1.6; transition: color 0.3s;
        }
        .mgmt-summary-section-body p { margin: 0; }

        /* ══ Changes ═════════════════════════════════════════════ */
        .mgmt-changes-group { margin-bottom: 14px; }
        .mgmt-changes-group-label {
            display: flex; align-items: center; gap: 7px;
            font-weight: 700; color: var(--mgmt-accent);
            font-size: 0.85rem; margin-bottom: 8px;
        }
        .mgmt-changes-count {
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-badge-txt);
            padding: 2px 8px; border-radius: 10px;
            font-size: 0.72rem; font-weight: 700;
            transition: background 0.3s, color 0.3s;
        }
        .mgmt-change-item {
            display: grid;
            grid-template-columns: 105px 1fr auto;
            gap: 8px; align-items: center;
            padding: 7px 10px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 8px; margin-bottom: 5px;
            font-size: 0.82rem; transition: all 0.2s;
        }
        .mgmt-change-item:hover {
            border-color: var(--mgmt-accent);
            transform: translateX(-2px);
        }
        .mgmt-change-number {
            color: var(--mgmt-accent);
            font-weight: 700; font-family: monospace;
        }
        .mgmt-change-name {
            color: var(--mgmt-text);
            overflow: hidden; text-overflow: ellipsis;
            white-space: nowrap; transition: color 0.3s;
        }
        .mgmt-change-status {
            font-size: 0.72rem; font-weight: 600;
            white-space: nowrap; padding: 2px 8px;
            border-radius: 8px;
            background: rgba(34,197,94,0.1); color: #16a34a;
            border: 1px solid rgba(34,197,94,0.2);
        }
        [data-theme="dark"] .mgmt-change-status {
            background: rgba(34,197,94,0.12); color: #86efac;
            border-color: rgba(34,197,94,0.25);
        }

        /* ══ Add Button ══════════════════════════════════════════ */
        .mgmt-add-btn {
            display: flex; align-items: center; gap: 5px;
            padding: 5px 12px;
            background: linear-gradient(135deg,#7c3aed,#a78bfa);
            color: white; border: none; border-radius: 7px;
            cursor: pointer; font-size: 0.8rem; font-weight: 600;
            transition: all 0.2s;
            box-shadow: 0 2px 6px rgba(124,58,237,0.3);
        }
        .mgmt-add-btn:hover {
            transform: translateY(-1px);
            box-shadow: 0 4px 12px rgba(124,58,237,0.4);
        }

        /* ══ Incidents ═══════════════════════════════════════════ */
        .mgmt-incidents-list {
            display: flex; flex-direction: column; gap: 5px;
        }
        /* ══ Incidents (המשך) ════════════════════════════════════ */
        .mgmt-incident-card {
            border-radius: 7px;
            border-right: 3px solid var(--mgmt-incident-border);
            background: var(--mgmt-incident-open);
            padding: 5px 8px;
            border-top: 1px solid rgba(239,68,68,0.15);
            border-bottom: 1px solid rgba(239,68,68,0.15);
            border-left: 1px solid rgba(239,68,68,0.15);
            transition: all 0.2s;
        }
        .mgmt-incident-card:hover {
            transform: translateX(-2px);
            box-shadow: 0 4px 12px var(--mgmt-shadow);
        }
        .mgmt-incident-card.status-in_progress {
            border-right-color: #f59e0b;
            background: rgba(245,158,11,0.08);
            border-top-color: rgba(245,158,11,0.15);
            border-bottom-color: rgba(245,158,11,0.15);
            border-left-color: rgba(245,158,11,0.15);
        }
        .mgmt-incident-card.status-resolved {
            border-right-color: #22c55e;
            background: rgba(34,197,94,0.06);
            border-top-color: rgba(34,197,94,0.15);
            border-bottom-color: rgba(34,197,94,0.15);
            border-left-color: rgba(34,197,94,0.15);
        }
        .mgmt-incident-status-dot {
            width: 8px; height: 8px; border-radius: 50%;
            background: var(--mgmt-incident-border);
            display: inline-block; margin-left: 6px;
            animation: pulse 2s infinite;
        }
        .status-in_progress .mgmt-incident-status-dot {
            background: #f59e0b;
        }
        .status-resolved .mgmt-incident-status-dot {
            background: #22c55e; animation: none;
        }
        @keyframes pulse {
            0%,100% { opacity:1 } 50% { opacity:0.4 }
        }
        .mgmt-incident-header {
            display: flex; align-items: center;
            justify-content: space-between;
            margin-bottom: 0; min-height: 24px; gap: 6px;
        }
        .mgmt-incident-actions {
            display: flex; align-items: center;
            gap: 3px; flex-shrink: 0;
        }
        .mgmt-incident-actions .mgmt-icon-btn {
            width: 23px; height: 23px; font-size: .7rem;
        }
        .mgmt-incident-heading {
            font-size: .74rem; font-weight: 700;
            overflow: hidden; text-overflow: ellipsis;
            white-space: nowrap; min-width: 0; flex: 1;
        }
        .mgmt-incident-expand { margin-top: 2px; }
        .mgmt-incident-expand summary {
            cursor: pointer; color: var(--mgmt-accent);
            font-size: .7rem; width: fit-content;
        }
        .mgmt-incident-expand[open] summary { margin-bottom: 7px; }
        .mgmt-incident-fields {
            display: grid;
            grid-template-columns: repeat(auto-fit,minmax(150px,1fr));
            gap: 8px; font-size: .8rem; color: var(--mgmt-text);
        }
        .mgmt-incident-fields strong { color: var(--mgmt-accent); }
        .mgmt-incident-details,
        .mgmt-incident-notes {
            font-size: 0.78rem; color: var(--mgmt-text-sec);
            margin-top: 6px; padding: 6px 8px;
            background: var(--mgmt-hover); border-radius: 6px;
            line-height: 1.5; border: 1px solid var(--mgmt-border);
            transition: all 0.3s;
        }
        .mgmt-incident-resolution {
            font-size: 0.78rem; color: #16a34a;
            margin-top: 6px; display: flex; gap: 6px;
            align-items: flex-start; padding: 5px 8px;
            background: rgba(34,197,94,0.07); border-radius: 6px;
        }
        [data-theme="dark"] .mgmt-incident-resolution {
            color: #86efac; background: rgba(34,197,94,0.1);
        }

        /* ══ Chat ════════════════════════════════════════════════ */
        .mgmt-chat-body {
            padding: 10px; overflow-y: auto;
            flex: 1; min-height: 0; max-height: none;
            display: flex; flex-direction: column; gap: 8px;
            scrollbar-width: thin;
            scrollbar-color: var(--mgmt-scroll) transparent;
        }
        .mgmt-chat-body::-webkit-scrollbar { width: 5px; }
        .mgmt-chat-body::-webkit-scrollbar-thumb {
            background: var(--mgmt-scroll); border-radius: 3px; }

        .mgmt-chat-input-area {
            display: flex; gap: 8px; padding: 10px 12px;
            border-top: 1px solid var(--mgmt-border);
            flex-shrink: 0; align-items: flex-end;
            transition: border-color 0.3s;
        }
        .mgmt-chat-input {
            flex: 1; background: var(--mgmt-input-bg);
            border: 1.5px solid var(--mgmt-input-border);
            border-radius: 8px; color: var(--mgmt-text);
            padding: 8px 12px; font-size: 0.88rem;
            outline: none; transition: all 0.2s;
            direction: rtl; font-family: inherit;
        }
        .mgmt-chat-input:focus {
            border-color: var(--mgmt-accent);
            box-shadow: 0 0 0 3px rgba(102,126,234,0.12);
            background: var(--mgmt-card);
        }
        .mgmt-chat-input::placeholder { color: var(--mgmt-text-sec); }

        .mgmt-chat-send-btn {
            padding: 8px 14px;
            background: linear-gradient(135deg,#7c3aed,#a78bfa);
            color: white; border: none; border-radius: 8px;
            cursor: pointer; transition: all 0.2s;
            box-shadow: 0 2px 6px rgba(124,58,237,0.3);
            flex-shrink: 0;
        }
        .mgmt-chat-send-btn:hover {
            transform: translateY(-1px);
            box-shadow: 0 4px 12px rgba(124,58,237,0.4);
        }

        .mgmt-chat-message {
            padding: 5px 8px; border-radius: 10px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            transition: all 0.2s;
        }
        .mgmt-chat-message:hover {
            border-color: var(--mgmt-accent);
            background: var(--mgmt-badge-bg);
        }
        .mgmt-chat-message.own-message {
            background: var(--mgmt-chat-own);
            border-color: rgba(102,126,234,0.25);
        }
        .mgmt-chat-message.team-noc {
            border-right: 4px solid var(--mgmt-chat-noc);
            background: rgba(96,165,250,0.07);
        }
        .mgmt-chat-message.team-noc:hover {
            background: rgba(96,165,250,0.13);
            border-color: var(--mgmt-chat-noc);
        }
        .mgmt-chat-message.team-moked {
            border-right: 4px solid var(--mgmt-chat-moked);
            background: rgba(245,158,11,0.07);
        }
        .mgmt-chat-message.team-moked:hover {
            background: rgba(245,158,11,0.13);
            border-color: var(--mgmt-chat-moked);
        }

        /* הוסף גם header צבע: */
        .mgmt-chat-message.team-noc .mgmt-chat-author {
            color: var(--mgmt-chat-noc);
        }
        .mgmt-chat-message.team-moked .mgmt-chat-author {
            color: var(--mgmt-chat-moked);
        }
        .mgmt-chat-message-header {
            display: flex; align-items: center; gap: 8px;
            margin-bottom: 6px; flex-wrap: wrap;
        }
        .mgmt-chat-author {
            font-weight: 700; font-size: 0.82rem;
            color: var(--mgmt-accent);
            display: flex; align-items: center; gap: 5px;
            transition: color 0.3s;
        }
        .mgmt-chat-team-badge {
            font-size: 0.7rem; padding: 2px 7px;
            border-radius: 10px; font-weight: 600;
        }
        .mgmt-chat-team-badge.team-noc {
            background: rgba(96,165,250,0.15);
            color: var(--mgmt-chat-noc);
            border: 1px solid rgba(96,165,250,0.3);
        }
        .mgmt-chat-team-badge.team-moked {
            background: rgba(245,158,11,0.15);
            color: var(--mgmt-chat-moked);
            border: 1px solid rgba(245,158,11,0.3);
        }
        .mgmt-chat-time {
            font-size: 0.7rem; color: var(--mgmt-text-sec);
            margin-right: auto; transition: color 0.3s;
        }
        .mgmt-chat-actions {
            display: flex; gap: 4px;
            opacity: 0; transition: opacity 0.2s;
        }
        .mgmt-chat-message:hover .mgmt-chat-actions { opacity: 1; }
        .mgmt-chat-message-body {
            font-size: 0.88rem; color: var(--mgmt-text);
            line-height: 1.5; transition: color 0.3s;
        }
        .mgmt-chat-edit-area {
            display: flex; flex-direction: column; gap: 6px;
        }
        .mgmt-chat-edit-input {
            width: 100%; min-height: 60px; resize: vertical;
        }
        .mgmt-chat-edit-actions {
            display: flex; gap: 6px; justify-content: flex-end;
        }
        
        /* ══ "נערך ע"י" - מוטמע ב-header ════════════════ */
        .mgmt-chat-edited-inline {
            display: inline-flex;
            align-items: center;
            gap: 3px;
            font-size: 0.68rem;
            color: var(--mgmt-text-sec);
            font-style: italic;
            opacity: 0.75;
            background: var(--mgmt-hover);
            padding: 1px 6px;
            border-radius: 8px;
            border: 1px solid var(--mgmt-border);
            white-space: nowrap;
            transition: opacity 0.2s;
        }
        .mgmt-chat-edited-inline i {
            font-size: 0.6rem;
            color: var(--mgmt-accent);
        }
        .mgmt-chat-message:hover .mgmt-chat-edited-inline {
            opacity: 1;
        }

        /* ══ [חדש] באנר היסטוריה ════════════════════════════════ */
        .mgmt-chat-history-banner {
            text-align: center;
            font-size: 0.74rem;
            color: var(--mgmt-text-sec);
            padding: 6px 10px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 8px;
            margin-bottom: 4px;
        }
        .mgmt-chat-history-banner i {
            margin-left: 4px;
        }

        /* ══ Chat Textarea ═══════════════════════════════════════ */
        .mgmt-chat-textarea {
            resize: none;
            min-height: 38px;
            max-height: 120px;
            overflow-y: auto;
            line-height: 1.5;
            padding-top: 9px;
            padding-bottom: 9px;
            vertical-align: middle;
            transition: height 0.1s ease,
                        border-color 0.2s,
                        box-shadow 0.2s;
        }
        .mgmt-chat-textarea::-webkit-scrollbar { width: 4px; }
        .mgmt-chat-textarea::-webkit-scrollbar-thumb {
            background: var(--mgmt-scroll); border-radius: 2px; }

        /* ══ Buttons ═════════════════════════════════════════════ */
        .mgmt-btn {
            display: inline-flex; align-items: center; gap: 6px;
            padding: 8px 16px; border-radius: 8px; cursor: pointer;
            font-size: 0.88rem; font-weight: 600; border: none;
            font-family: inherit; transition: all 0.2s;
        }
        .mgmt-btn-primary {
            background: linear-gradient(135deg,#7c3aed,#a78bfa);
            color: white;
            box-shadow: 0 2px 8px rgba(124,58,237,0.3);
        }
        .mgmt-btn-primary:hover {
            transform: translateY(-1px);
            box-shadow: 0 4px 12px rgba(124,58,237,0.4);
        }
        .mgmt-btn-secondary {
            background: var(--mgmt-hover);
            color: var(--mgmt-text-sec);
            border: 1px solid var(--mgmt-border);
        }
        .mgmt-btn-secondary:hover {
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-text);
            border-color: var(--mgmt-accent);
        }
        .mgmt-btn-sm { padding: 5px 10px; font-size: 0.78rem; }

        .mgmt-icon-btn {
            width: 28px; height: 28px;
            display: flex; align-items: center;
            justify-content: center;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 6px; cursor: pointer;
            color: var(--mgmt-text-sec);
            font-size: 0.75rem; transition: all 0.2s;
        }
        .mgmt-icon-btn:hover {
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-text);
            border-color: var(--mgmt-accent);
        }
        .mgmt-delete-btn:hover {
            background: rgba(239,68,68,0.15);
            border-color: rgba(239,68,68,0.4);
            color: #ef4444;
        }
        .mgmt-edit-btn:hover {
            background: var(--mgmt-badge-bg);
            border-color: var(--mgmt-accent);
            color: var(--mgmt-accent);
        }

        /* ══ Modal ═══════════════════════════════════════════════ */
        .mgmt-modal-overlay {
            position: fixed; inset: 0;
            background: rgba(0,0,0,0.6);
            z-index: 10000;
            display: flex; align-items: center;
            justify-content: center;
            direction: rtl;
            backdrop-filter: blur(4px);
        }
        .mgmt-modal-box {
            background: var(--mgmt-card);
            border: 1px solid var(--mgmt-border);
            border-radius: 16px;
            width: 92%; max-width: 740px; max-height: 90vh;
            display: flex; flex-direction: column;
            overflow: hidden;
            box-shadow: 0 20px 60px rgba(0,0,0,0.3);
            animation: mgmtModalIn 0.2s ease;
            transition: background 0.3s, border-color 0.3s;
        }
        @keyframes mgmtModalIn {
            from { opacity:0; transform:translateY(-16px) scale(0.97); }
            to   { opacity:1; transform:translateY(0) scale(1); }
        }
        .mgmt-modal-header {
            display: flex; align-items: center;
            justify-content: space-between;
            padding: 16px 20px;
            background: var(--mgmt-card-header);
            border-bottom: 1px solid var(--mgmt-border);
            flex-shrink: 0;
            transition: background 0.3s, border-color 0.3s;
        }
        .mgmt-modal-header h3 {
            margin: 0; font-size: 1rem;
            color: var(--mgmt-heading);
            display: flex; align-items: center; gap: 8px;
            transition: color 0.3s;
        }
        .mgmt-modal-header h3 i { color: var(--mgmt-accent); }
        .mgmt-modal-close {
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            color: var(--mgmt-text-sec);
            border-radius: 50%; width: 32px; height: 32px;
            cursor: pointer;
            display: flex; align-items: center;
            justify-content: center;
            font-size: 0.9rem; transition: all 0.2s;
        }
        .mgmt-modal-close:hover {
            background: rgba(239,68,68,0.15);
            color: #ef4444;
            border-color: rgba(239,68,68,0.4);
            transform: rotate(90deg);
        }
        .mgmt-modal-body {
            padding: 20px; overflow-y: auto; flex: 1;
            display: flex; flex-direction: column; gap: 14px;
            transition: background 0.3s;
        }
        .mgmt-modal-footer {
            display: flex; gap: 10px; justify-content: flex-end;
            padding: 14px 20px;
            border-top: 1px solid var(--mgmt-border);
            background: var(--mgmt-card-header);
            flex-shrink: 0;
            transition: background 0.3s, border-color 0.3s;
        }
        .mgmt-modal-box form {
            display: flex; flex-direction: column;
            min-height: 0; overflow: hidden;
        }
        .mgmt-modal-box form .mgmt-modal-body { min-height: 0; }

        /* ══ Form ════════════════════════════════════════════════ */
        .mgmt-form-group {
            display: flex; flex-direction: column; gap: 5px;
        }
        .mgmt-form-group label {
            font-size: 0.82rem; color: var(--mgmt-text-sec);
            font-weight: 600; transition: color 0.3s;
        }
        .mgmt-input {
            background: var(--mgmt-input-bg);
            border: 1.5px solid var(--mgmt-input-border);
            border-radius: 8px; color: var(--mgmt-text);
            padding: 9px 12px; font-size: 0.9rem; outline: none;
            font-family: inherit; transition: all 0.2s;
            direction: rtl; width: 100%; box-sizing: border-box;
        }
        .mgmt-input:focus {
            border-color: var(--mgmt-accent);
            box-shadow: 0 0 0 3px rgba(102,126,234,0.15);
            background: var(--mgmt-card);
        }
        .mgmt-input::placeholder { color: var(--mgmt-text-sec); }
        .mgmt-textarea { min-height: 80px; resize: vertical; }

        /* ══ States ══════════════════════════════════════════════ */
        .mgmt-loading {
            text-align: center; padding: 24px;
            color: var(--mgmt-text-sec);
        }
        .mgmt-loading i {
            font-size: 1.5rem; color: var(--mgmt-accent);
        }
        .mgmt-no-data {
            text-align: center; color: var(--mgmt-no-data);
            font-size: 0.85rem; padding: 12px;
            font-style: italic; transition: color 0.3s;
        }
        .mgmt-error {
            text-align: center; color: #f87171;
            font-size: 0.85rem; padding: 12px;
        }

        /* ══ [חדש] טבלת הרשאות ═══════════════════════════════════ */
        .mgmt-perm-info {
            padding: 10px 14px;
            background: rgba(102,126,234,0.08);
            border: 1px solid rgba(102,126,234,0.2);
            border-radius: 8px;
            font-size: 0.84rem;
            color: var(--mgmt-text);
            display: flex;
            align-items: flex-start;
            gap: 8px;
        }
        .mgmt-perm-info i {
            color: var(--mgmt-accent);
            margin-top: 2px;
            flex-shrink: 0;
        }

        .mgmt-perm-add-form {
            padding: 14px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 10px;
        }
        .mgmt-perm-add-form h4 {
            margin: 0 0 12px;
            font-size: 0.88rem;
            color: var(--mgmt-heading);
            display: flex;
            align-items: center;
            gap: 7px;
        }
        .mgmt-perm-add-form h4 i { color: var(--mgmt-accent); }

        .mgmt-perm-form-row {
            display: flex;
            gap: 10px;
            align-items: center;
            flex-wrap: wrap;
        }
        .mgmt-perm-select {
            flex: 1;
            min-width: 160px;
        }

        .mgmt-perm-table-wrapper h4 {
            margin: 0 0 10px;
            font-size: 0.88rem;
            color: var(--mgmt-heading);
            display: flex;
            align-items: center;
            gap: 7px;
        }
        .mgmt-perm-table-wrapper h4 i { color: var(--mgmt-accent); }

        .mgmt-perm-table {
            width: 100%;
            border-collapse: collapse;
            font-size: 0.84rem;
        }
        .mgmt-perm-table th {
            background: var(--mgmt-hover);
            color: var(--mgmt-accent);
            font-weight: 700;
            padding: 8px 12px;
            text-align: right;
            border-bottom: 2px solid var(--mgmt-border);
        }
        .mgmt-perm-table td {
            padding: 8px 12px;
            border-bottom: 1px solid var(--mgmt-border);
            color: var(--mgmt-text);
            vertical-align: middle;
        }
        .mgmt-perm-table tr:last-child td {
            border-bottom: none;
        }
        .mgmt-perm-table tr:hover td {
            background: var(--mgmt-hover);
        }

        /* ══ [חדש] Team pill ══════════════════════════════════════ */
        .mgmt-team-pill {
            display: inline-block;
            padding: 2px 10px;
            border-radius: 10px;
            font-size: 0.75rem;
            font-weight: 700;
        }
        .mgmt-team-pill.team-noc {
            background: rgba(96,165,250,0.15);
            color: var(--mgmt-chat-noc);
            border: 1px solid rgba(96,165,250,0.3);
        }
        .mgmt-team-pill.team-moked {
            background: rgba(245,158,11,0.15);
            color: var(--mgmt-chat-moked);
            border: 1px solid rgba(245,158,11,0.3);
        }

        /* ══ Shift timeline ══════════════════════════════════════ */
        .mgmt-shift-timeline {
            display: flex; flex-direction: row; gap: 12px;
        }
        .mgmt-shift-group {
            padding: 12px; border: 1px solid var(--mgmt-border);
            border-radius: 10px; background: var(--mgmt-hover);
            flex: 1;
        }
        .mgmt-shift-group.current {
            border: 2px solid var(--mgmt-accent);
            background: var(--mgmt-badge-bg);
        }
        .mgmt-shift-group-header {
            display: flex; flex-wrap: wrap; align-items: center;
            justify-content: space-between; gap: 8px;
            font-size: .82rem; color: var(--mgmt-text);
            margin-bottom: 8px;
        }
        .mgmt-shift-group.current .mgmt-shift-group-header strong {
            color: var(--mgmt-accent);
        }

        /* ══ Summary navigation ══════════════════════════════════ */
        .mgmt-widget-summary .mgmt-widget-header { flex-wrap: wrap; }
        .mgmt-summary-navigation {
            display: flex; align-items: center;
            justify-content: center; flex-wrap: wrap; gap: 6px;
            margin-inline-start: auto;
        }
        .mgmt-summary-navigation button {
            cursor: pointer; padding: 5px 8px;
            border: 1px solid var(--mgmt-border);
            border-radius: 8px;
            background: var(--mgmt-card);
            color: var(--mgmt-accent); font: inherit;
        }
        .mgmt-summary-navigation button:hover:not(:disabled) {
            background: var(--mgmt-badge-bg);
        }
        .mgmt-summary-navigation button:disabled {
            opacity: .35; cursor: not-allowed;
        }
        .mgmt-summary-navigation span {
            font-size: .78rem; font-weight: 700;
            color: var(--mgmt-text); white-space: nowrap;
        }
        .mgmt-summary-navigation .mgmt-summary-today-btn {
            white-space: nowrap;
            font-size: .75rem; font-weight: 700;
        }

        /* ══ Responsive ══════════════════════════════════════════ */
        @media (max-width: 1024px) {
            .mgmt-grid {
                grid-template-columns: 1fr 1fr;
                grid-template-rows: auto;
                height: auto;
            }
            .mgmt-widget-shift    { grid-column:1; grid-row:1;
                                     height:fit-content; }
            .mgmt-widget-summary  { grid-column:2; grid-row:1/3; }
            .mgmt-widget-incidents{ grid-column:1; grid-row:2; }
            .mgmt-widget-changes  { grid-column:1; grid-row:3; }
            .mgmt-widget-chat     { grid-column:2; grid-row:3;
                                     height:400px; bottom:0; }
            .mgmt-chat-modal-box {
                width: 98%; height: 92vh; max-height: 92vh;
            }
            .mgmt-search-wrapper { max-width: 100%; }
        }

        @media (max-width: 640px) {
            .mgmt-grid { grid-template-columns: 1fr; }
            .mgmt-widget-shift,
            .mgmt-widget-summary,
            .mgmt-widget-incidents,
            .mgmt-widget-changes,
            .mgmt-widget-chat {
                grid-column: 1; grid-row: auto;
                height: auto; bottom: 0;
            }
            .mgmt-header { flex-wrap: wrap; }
            .mgmt-title  { font-size: 1.1rem; }
            .mgmt-search-wrapper { min-width: 100%; order: 3; }
            .mgmt-chat-modal-box {
                width: 100%; height: 100vh;
                max-height: 100vh; border-radius: 0;
            }
            .mgmt-incident-fields {
                grid-template-columns: 1fr;
            }
            .mgmt-perm-form-row { flex-direction: column; }
            .mgmt-perm-select   { width: 100%; }
        }
        .mgmt-search-input::-webkit-search-cancel-button {
            -webkit-appearance: none;
            appearance: none;
            display: none;
        }
        /* ══ Header Actions - יישור שמאל ════════════════════════ */
        .mgmt-header-actions {
            display: flex;
            align-items: center;
            gap: 10px;
            margin-inline-start: auto;
            flex-shrink: 0;
        }

        .mgmt-perm-user-search-wrapper {
            position: relative;
            flex: 1;
            min-width: 160px;
        }
        .mgmt-perm-user-dropdown {
            position: absolute;
            top: 100%;
            right: 0;
            left: 0;
            z-index: 9999;
            background: var(--mgmt-card);
            border: 1px solid var(--mgmt-border);
            border-radius: 8px;
            box-shadow: 0 6px 20px rgba(0,0,0,0.15);
            max-height: 200px;
            overflow-y: auto;
        }
        .mgmt-perm-user-option {
            padding: 8px 12px;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 0.84rem;
            color: var(--mgmt-text);
            border-bottom: 1px solid var(--mgmt-border);
        }
        .mgmt-perm-user-option:last-child {
            border-bottom: none;
        }
        .mgmt-perm-user-option:hover {
            background: var(--mgmt-hover);
        }
        .mgmt-perm-user-option i {
            color: var(--mgmt-accent);
            font-size: 0.8rem;
        }
        .mgmt-perm-user-role {
            margin-right: auto;
            font-size: 0.72rem;
            color: var(--mgmt-text-sec);
            background: var(--mgmt-badge-bg);
            padding: 1px 6px;
            border-radius: 8px;
        }
        .mgmt-header-shift i     { color: #f59e0b !important; }
        .mgmt-header-summary i   { color: #8b5cf6 !important; }
        .mgmt-header-changes i   { color: #10b981 !important; }
        .mgmt-header-incidents i { color: #ef4444 !important; }
        .mgmt-header-chat i      { color: #3b82f6 !important; }

        .shift-color-morning {
            border-top: 3px solid #f59e0b;
        }
        .shift-color-morning.current {
            background: rgba(245,158,11,0.08);
            border: 2px solid #f59e0b;
        }
        .shift-color-morning .mgmt-shift-group-header strong {
            color: #f59e0b;
        }
        .shift-color-morning .mgmt-shift-icon { color: #f59e0b; }

        .shift-color-afternoon {
            border-top: 3px solid #3b82f6;
        }
        .shift-color-afternoon.current {
            background: rgba(59,130,246,0.08);
            border: 2px solid #3b82f6;
        }
        .shift-color-afternoon .mgmt-shift-group-header strong {
            color: #3b82f6;
        }
        .shift-color-afternoon .mgmt-shift-icon { color: #3b82f6; }

        .shift-color-night {
            border-top: 3px solid #8b5cf6;
        }
        .shift-color-night.current {
            background: rgba(139,92,246,0.08);
            border: 2px solid #8b5cf6;
        }
        .shift-color-night .mgmt-shift-group-header strong {
            color: #8b5cf6;
        }
        .shift-color-night .mgmt-shift-icon { color: #8b5cf6; }
        .mgmt-chat-archive {
            border: 1px solid var(--mgmt-border);
            border-radius: 10px;
            margin-bottom: 10px;
            overflow: hidden;
        }
        .mgmt-chat-archive-summary {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 10px 14px;
            cursor: pointer;
            font-size: 0.84rem;
            font-weight: 700;
            color: var(--mgmt-text-sec);
            background: var(--mgmt-hover);
            list-style: none;
            user-select: none;
            transition: background 0.2s;
        }
        .mgmt-chat-archive-summary::-webkit-details-marker {
            display: none;
        }
        .mgmt-chat-archive-summary:hover {
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-accent);
        }
        .mgmt-chat-archive-summary i {
            color: var(--mgmt-accent);
        }
        .mgmt-chat-archive-count {
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-badge-txt);
            padding: 1px 8px;
            border-radius: 10px;
            font-size: 0.72rem;
            margin-right: auto;
        }
        .mgmt-chat-archive-body {
            padding: 8px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            border-top: 1px solid var(--mgmt-border);
            max-height: 300px;
            overflow-y: auto;
        }
        .mgmt-summary-divider {
            height: 5px;
            background: var(--mgmt-border);
            margin: 14px 0;
            position: relative;
        }
        .mgmt-changes-calendar-link {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 4px 10px;
            background: var(--mgmt-badge-bg);
            border: 1px solid var(--mgmt-border);
            border-radius: 7px;
            color: var(--mgmt-badge-txt);
            font-size: 0.78rem;
            font-weight: 600;
            text-decoration: none;
            transition: all 0.2s;
            white-space: nowrap;
        }
        .mgmt-changes-calendar-link:hover {
            background: var(--mgmt-accent);
            color: #fff;
            border-color: var(--mgmt-accent);
            transform: translateY(-1px);
        }
        .mgmt-changes-calendar-link i {
            font-size: 0.72rem;
            color: inherit !important;
        }
        /* ══ Quick Info Tags ═════════════════════════════════════ */
        .mgmt-incident-quick-info {
            display: flex;
            align-items: center;
            gap: 5px;
            flex-wrap: wrap;
            margin-right: 8px;
        }

        .mgmt-incident-tag {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 2px 8px;
            border-radius: 8px;
            font-size: 0.7rem;
            font-weight: 600;
            white-space: nowrap;
            border: 1px solid transparent;
        }

        /* סטטוס */
        .tag-status-open {
            background: rgba(239,68,68,0.12);
            color: #ef4444;
            border-color: rgba(239,68,68,0.25);
        }
        .tag-status-in_progress {
            background: rgba(245,158,11,0.12);
            color: #f59e0b;
            border-color: rgba(245,158,11,0.25);
        }
        .tag-status-resolved {
            background: rgba(34,197,94,0.12);
            color: #22c55e;
            border-color: rgba(34,197,94,0.25);
        }

        /* השפעה */
        .tag-impact {
            background: rgba(102,126,234,0.1);
            color: var(--mgmt-accent);
            border-color: rgba(102,126,234,0.2);
        }

        /* צוות */
        .tag-group {
            background: var(--mgmt-hover);
            color: var(--mgmt-text-sec);
            border-color: var(--mgmt-border);
        }

        /* ══ Expanded Body ═══════════════════════════════════════ */
        .mgmt-incident-expand-body {
            padding: 10px 8px 6px;
            border-top: 1px solid var(--mgmt-border);
            margin-top: 6px;
            animation: mgmtFadeIn 0.15s ease;
        }

        .mgmt-incident-expanded {
            box-shadow: 0 4px 16px var(--mgmt-shadow);
        }

        .mgmt-incident-header {
            cursor: pointer;
            user-select: none;
        }
        .mgmt-incident-header:hover {
            background: var(--mgmt-hover);
            border-radius: 6px;
        }

        /* ══ View Modal ══════════════════════════════════════════ */
        .mgmt-incident-view-tags {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
            margin-bottom: 16px;
        }

        .mgmt-incident-view-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 10px;
            margin-bottom: 16px;
        }

        .mgmt-incident-view-row {
            display: flex;
            flex-direction: column;
            gap: 3px;
            padding: 8px 10px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 8px;
            font-size: 0.84rem;
        }
        .mgmt-incident-view-row strong {
            font-size: 0.74rem;
            color: var(--mgmt-accent);
            font-weight: 700;
        }
        .mgmt-incident-view-row span {
            color: var(--mgmt-text);
            font-weight: 500;
        }

        .mgmt-incident-view-section {
            margin-bottom: 12px;
        }
        .mgmt-incident-view-section-title {
            display: flex;
            align-items: center;
            gap: 7px;
            font-size: 0.84rem;
            font-weight: 700;
            color: var(--mgmt-accent);
            margin-bottom: 7px;
        }
        .mgmt-archive-open-btn {
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            padding: 10px 14px;
            margin-top: 8px;
            background: var(--mgmt-hover);
            border: 1px solid var(--mgmt-border);
            border-radius: 10px;
            color: var(--mgmt-text-sec);
            font-size: 0.84rem;
            font-weight: 700;
            cursor: pointer;
            transition: all 0.2s;
            font-family: inherit;
            direction: rtl;
        }
        .mgmt-archive-open-btn:hover {
            background: var(--mgmt-badge-bg);
            color: var(--mgmt-accent);
            border-color: var(--mgmt-accent);
        }
        .mgmt-archive-open-btn i {
            color: var(--mgmt-accent);
        }
        `;

        document.head.appendChild(style);
    }
}
