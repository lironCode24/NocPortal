(function () {
    const demoAlerts = [
        {
            severity: 'CRITICAL',
            status: 'OPEN',
            message: 'דמו: עומס CPU חריג בשרת APP-DEMO-01',
            host: 'APP-DEMO-01',
            hostAddress: '192.0.2.10',
            assignee: 'צוות NOC',
            isDemo: true
        },
        {
            severity: 'MAJOR',
            status: 'ACK',
            message: 'דמו: אובדן תקשורת מול מתג LAB-DEMO-SW-02',
            host: 'LAB-DEMO-SW-02',
            hostAddress: '198.51.100.20',
            assignee: 'צוות תקשורת',
            isDemo: true
        },
        {
            severity: 'MAJOR',
            status: 'OPEN',
            message: 'דמו: נפח אחסון מתקרב לסף בשרת DB-DEMO-03',
            host: 'DB-DEMO-03',
            hostAddress: '203.0.113.30',
            assignee: 'צוות תשתיות',
            isDemo: true
        }
    ];
    const state = { alerts: demoAlerts, servers: [], changes: [], phones: [] };
    let activeTab = 'alerts';

    const $ = (id) => document.getElementById(id);
    const escapeHtml = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

    function normalizeText(value) {
        return String(value ?? '').toLowerCase();
    }

    function matchesSearch(text) {
        const term = normalizeText($('mobileSearch').value.trim());
        return !term || normalizeText(text).includes(term);
    }

    function renderAlerts() {
        const filtered = state.alerts.filter((a) =>
            matchesSearch([a.message, a.host, a.hostAddress, a.contacts, a.assignee].join(' '))
        );

        if (!filtered.length) {
            $('alertsList').innerHTML = '<div class="empty-state">אין התראות להצגה</div>';
            return;
        }

        $('alertsList').innerHTML = filtered.map((a) => {
            const severity = String(a.severity || 'UNKNOWN').toUpperCase();
            const cls = severity === 'CRITICAL' ? 'severity-critical'
                : severity === 'MAJOR' ? 'severity-major'
                : severity === 'OK' ? 'severity-ok'
                : 'severity-unknown';
            const responsible = a.assignee || a.contacts || 'לא הוגדר אחראי';
            return `<article class="alert-card">
                <div class="severity-strip ${cls}" title="${escapeHtml(severity)}"></div>
                <div class="alert-body">
                    <div class="alert-message">
                        ${escapeHtml(a.message || a.host || 'התראה')}
                        ${a.isDemo ? '<span class="demo-badge">דמו</span>' : ''}
                    </div>
                    <div class="alert-meta">
                        אחראי: <strong>${escapeHtml(responsible)}</strong>
                        ${a.host ? ` · שרת: ${escapeHtml(a.host)}` : ''}
                    </div>
                </div>
            </article>`;
        }).join('');
    }

    function renderServers() {
        const filtered = state.servers.filter((s) =>
            matchesSearch([s.Name, s.name, s.SystemName, s.systemName, s.Environment, s.environment].join(' '))
        );
        if (!filtered.length) {
            $('serversList').innerHTML = '<div class="empty-state">אין שרתים להצגה</div>';
            return;
        }
        $('serversList').innerHTML = filtered.map((s) => {
            const name = s.Name || s.name || '-';
            const system = s.SystemName || s.systemName || '-';
            const environment = s.Environment || s.environment || '-';
            const ip = s.PrimaryIP || s.primaryIP || s.IPAddress || s.ipAddress || s.HostAddress || s.hostAddress || '';
            return `<article class="data-card">
                <h3>${escapeHtml(name)}</h3>
                <p><strong>מערכת:</strong> ${escapeHtml(system)}</p>
                <p><strong>סביבה:</strong> ${escapeHtml(environment)}${ip ? ` · ${escapeHtml(ip)}` : ''}</p>
            </article>`;
        }).join('');
    }

    function renderChanges() {
        const filtered = state.changes.filter((c) =>
            matchesSearch([c.Number, c.Name, c.System, c.Status, c.ExecutingTeam].join(' '))
        );
        if (!filtered.length) {
            $('changesList').innerHTML = '<div class="empty-state">אין שינויים להצגה</div>';
            return;
        }
        $('changesList').innerHTML = filtered.map((c) =>
            `<article class="data-card">
                <h3>${escapeHtml(c.Name || c.Number || 'שינוי')}</h3>
                <p><strong>מספר:</strong> ${escapeHtml(c.Number || '-')} · <strong>סטטוס:</strong> ${escapeHtml(c.Status || '-')}</p>
                <p><strong>מערכת:</strong> ${escapeHtml(c.System || '-')}</p>
                ${c.PlannedStartTime ? `<p><strong>מתוכנן:</strong> ${escapeHtml(c.PlannedStartTime)}</p>` : ''}
            </article>`
        ).join('');
    }

    function renderPhones() {
        const filtered = state.phones.filter((p) =>
            matchesSearch([p.fullName, p.role, p.department, p.team, p.phoneNumber, p.extension].join(' '))
        );
        if (!filtered.length) {
            $('phonesList').innerHTML = '<div class="empty-state">אין אנשי קשר להצגה</div>';
            return;
        }
        $('phonesList').innerHTML = filtered.map((p) =>
            `<article class="data-card">
                <h3>${escapeHtml(p.fullName || '-')}</h3>
                <p>${escapeHtml(p.role || '')}${p.department ? ` · ${escapeHtml(p.department)}` : ''}</p>
                ${p.phoneNumber ? `<p><strong>טלפון:</strong> <a href="tel:${escapeHtml(p.phoneNumber)}">${escapeHtml(p.phoneNumber)}</a></p>` : ''}
                ${p.extension ? `<p><strong>שלוחה:</strong> ${escapeHtml(p.extension)}</p>` : ''}
            </article>`
        ).join('');
    }

    function renderActive() {
        if (activeTab === 'alerts') renderAlerts();
        if (activeTab === 'servers') renderServers();
        if (activeTab === 'changes') renderChanges();
        if (activeTab === 'phones') renderPhones();
    }

    async function loadJson(url) {
        const response = await fetch(url, { credentials: 'omit', cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
    }

    async function refresh() {
        $('refreshButton').disabled = true;
        $('lastUpdated').textContent = 'מרענן...';
        try {
            const [alertsResult, serversResult, changesResult, phones] = await Promise.all([
                loadJson('/Alerts/GetAlerts'),
                loadJson('/Servers/GetServers'),
                loadJson('/Changes/GetChanges?page=1&pageSize=100'),
                loadJson('/PhoneDirectory/GetPhoneDirectory')
            ]);

            state.alerts = (alertsResult.alerts || []).filter((a) =>
                ['OPEN', 'ACK', 'ASSIGN'].includes(String(a.status || '').toUpperCase())
            ).concat(demoAlerts);
            state.servers = serversResult.servers || [];
            state.changes = changesResult.success ? (changesResult.changes || []) : [];
            state.phones = Array.isArray(phones) ? phones : [];
            $('lastUpdated').textContent = alertsResult.lastUpdated
                ? `עודכן ${alertsResult.lastUpdated}`
                : `עודכן ${new Date().toLocaleTimeString('he-IL')}`;
            renderActive();
        } catch (error) {
            $('lastUpdated').textContent = 'שגיאה ברענון';
            state.alerts = demoAlerts;
            renderAlerts();
            document.querySelectorAll('.content-list:not(#alertsList)').forEach((list) =>
                list.innerHTML = '<div class="empty-state">לא ניתן לטעון נתונים</div>'
            );
            console.error(error);
        } finally {
            $('refreshButton').disabled = false;
        }
    }

    document.querySelectorAll('.mobile-tabs button').forEach((button) => {
        button.addEventListener('click', () => {
            activeTab = button.dataset.tab;
            document.querySelectorAll('.mobile-tabs button').forEach((b) => b.classList.remove('active'));
            button.classList.add('active');
            document.querySelectorAll('.mobile-tab-panel').forEach((p) => p.classList.remove('active'));
            $(`${activeTab}Tab`).classList.add('active');
            renderActive();
        });
    });

    $('mobileSearch').addEventListener('input', renderActive);
    $('refreshButton').addEventListener('click', refresh);

    renderAlerts();
    refresh();
    setInterval(refresh, 60000);
})();
