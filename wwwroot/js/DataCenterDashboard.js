/**
 * DataCenterDashboard - דשבורד מפת חדר שרתים
 * מציג כפתורי גישה לחדרי השרתים עם תמונות - בסגנון הקיים
 */
class DataCenterDashboard {
    constructor(containerId) {
        this.containerId = containerId;
        this.container = null;
    }

    async initialize() {
        this.container = document.getElementById(this.containerId);
        if (!this.container) return;

        await this.ensureDataCenterManagerLoaded();
        await this.ensureRoomLayoutManagerLoaded();

        if (window.dataCenterManager && !window.dataCenterManager.isInitialized) {
            await window.dataCenterManager.initialize();
        }
        window.dataCenterManager?.createDataCenterModal?.();
        window.dataCenterManager?.createRackDetailsModal?.();

        // *** רק אם לא אותחל עדיין ***
        if (window.dataCenterManager?.initRoomLayouts &&
            !window.dataCenterManager._roomLayoutsInitialized) {

            window.dataCenterManager._roomLayoutsInitialized = true;
            await window.dataCenterManager.initRoomLayouts();

            // refreshRoomLayouts כבר נקרא מתוך initRoomLayouts
            // אין צורך לקרוא שוב
        } else if (window.dataCenterManager?.refreshRoomLayouts) {
            // כבר אותחל - רק רענן
            await window.dataCenterManager.refreshRoomLayouts();
        }

        await this.renderLayout();
        
        // *** loadCustomRoomsFromManager נקרא אחרי renderLayout
        //     כדי ש-customRoomButtons יהיה ב-DOM ***
        await this.loadCustomRoomsFromManager();

        this.setupEventListeners();
    }

    async ensureRoomLayoutManagerLoaded() {

        // כבר נטען
        if (typeof DataCenterManager !== 'undefined' &&
            typeof DataCenterManager.prototype.initRoomLayouts === 'function') {
            return;
        }

        await new Promise((resolve, reject) => {

            const existing = document.querySelector(
                'script[data-room-layout-manager]'
            );

            if (existing) {

                existing.addEventListener('load', resolve, { once: true });
                existing.addEventListener('error', reject, { once: true });
                return;
            }

            const script = document.createElement('script');

            script.src = '/js/RoomLayoutManager.js'; // להתאים לנתיב בפועל
            script.async = true;
            script.dataset.roomLayoutManager = 'true';

            script.onload = resolve;
            script.onerror = () =>
                reject(
                    new Error(
                        'Failed loading RoomLayoutManager.js'
                    )
                );

            document.head.appendChild(script);
        });

        // אימות
        if (typeof DataCenterManager === 'undefined' ||
            typeof DataCenterManager.prototype.initRoomLayouts !== 'function') {

            throw new Error(
                'RoomLayoutManager loaded but prototypes were not registered'
            );
        }
    }

    async loadCustomRoomsFromManager() {
        const manager = window.dataCenterManager;
        if (!manager) return;

        // *** במקום לבנות כרטיסים פשוטים - קרא לפונקציה הקיימת שכבר
        //     כוללת תמונות, כפתורי עריכה ומחיקה ***
        if (typeof manager.renderCustomRoomButtons === 'function') {
            manager.renderCustomRoomButtons();
        }
    }

    async renderLayout() {
        this.container.innerHTML = `
            <div class="dcd-wrapper">

                <!-- Toolbar -->
                <div class="dcd-toolbar">
                    <div class="dcd-toolbar-title">
                        <i class="fas fa-map-marked-alt"></i>
                        Data Center Map
                    </div>
                    <button class="dcd-nav-btn" id="dcdGoToMetricsBtn"
                            title="עבור לדשבורד מטריקות חיישנים">
                        <i class="fas fa-thermometer-half"></i>
                        <span>Rack Sensors</span>
                        <i class="fas fa-arrow-left"></i>
                    </button>
                </div>

                <!-- קוביות חדרי שרתים -->
                <div class="dcd-content">
                    <div class="datacenter-buttons">

                        <button id="dcdRGButton" class="datacenter-button">
                            <i class="fas fa-server"></i>
                            חדרי שרתים רמת גן
                            <img src="/images/RG_Room.png"
                                class="button-image"
                                alt="רמת גן"
                                onerror="this.style.display='none'">
                        </button>

                        <button id="dcdPTButton" class="datacenter-button">
                            <i class="fas fa-server"></i>
                            אתר פתח תקווה
                            <img src="/images/PT_room.png"
                                class="button-image"
                                alt="פתח תקווה"
                                onerror="this.style.display='none'">
                        </button>

                        <!-- *** שינוי: id תואם ל-renderCustomRoomButtons *** -->
                        <div id="customRoomButtons"
                            class="datacenter-buttons custom-room-buttons">
                        </div>

                    </div>
                </div>

            </div>
        `;

        this.addStyles();
    }

    // שינוי 4: הוספת פונקציית עזר _escapeHtml (אם לא קיימת)
    _escapeHtml(str) {
        if (!str) return '';
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    setupEventListeners() {
        // כפתור RG
        const rgBtn = this.container.querySelector('#dcdRGButton');
        if (rgBtn) {
            rgBtn.addEventListener('click', () => this.openDataCenter('RG'));
        }

        // כפתור PT
        const ptBtn = this.container.querySelector('#dcdPTButton');
        if (ptBtn) {
            ptBtn.addEventListener('click', () => this.openDataCenter('PT'));
        }

        // כפתור מעבר למטריקות
        const metricsBtn = this.container.querySelector('#dcdGoToMetricsBtn');
        if (metricsBtn) {
            metricsBtn.addEventListener('click', () => {
                window.location.href = '?dashboard=rack-metrics';
            });
        }
    }

    async openDataCenter(dcType) {
        try {
            await this.ensureDataCenterManagerLoaded();

            if (!window.dataCenterManager) {
                console.error('DataCenterManager not available');
                return;
            }

            window.dataCenterManager.createDataCenterModal();
            window.dataCenterManager.createRackDetailsModal();
            await window.dataCenterManager.showDataCenter(dcType);

        } catch (error) {
            console.error(`Error opening DataCenter ${dcType}:`, error);
        }
    }

    async ensureDataCenterManagerLoaded() {
        const ensureReady = async (manager) => {
            if (!manager) return;
            window.dataCenterManager = manager;
            if (!manager.isInitialized) {
                await manager.initialize();
            }
            manager.createDataCenterModal();
            manager.createRackDetailsModal();
            if (!manager.dataLoadingStatus?.PT ||
                !manager.dataLoadingStatus?.RG) {
                await manager.preloadDataCentersData();
            }
        };

        if (typeof dataCenterManager !== 'undefined') {
            await ensureReady(dataCenterManager);
            return;
        }

        if (typeof DataCenterManager !== 'undefined' && window.dataCenterManager) {
            await ensureReady(window.dataCenterManager);
            return;
        }

        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/js/DataCenterManager.js';
            script.onload = async () => {
                try {
                    await ensureReady(window.dataCenterManager || dataCenterManager);
                    resolve();
                } catch (err) {
                    reject(err);
                }
            };
            script.onerror = () =>
                reject(new Error('Failed to load DataCenterManager'));
            document.head.appendChild(script);
        });
    }

    async openCustomRoom(roomId, roomName) {
        try {
            await this.ensureDataCenterManagerLoaded();

            if (!window.dataCenterManager) {
                console.error('DataCenterManager not available');
                return;
            }

            window.dataCenterManager.createDataCenterModal();
            window.dataCenterManager.createRackDetailsModal();
            if (!window.dataCenterManager.isInitialized) {
                await window.dataCenterManager.initialize();
            }

            await window.dataCenterManager.showDataCenter(`layout:${roomId}`);

        } catch (error) {
            console.error(`Error opening custom room ${roomId}:`, error);
        }
    }

    addStyles() {
        if (document.getElementById('dcdStyles')) return;

        const style = document.createElement('style');
        style.id = 'dcdStyles';
        style.textContent = `
        /* ===== WRAPPER ===== */
        .dcd-wrapper {
            background: #121212;
            min-height: calc(100vh - 60px);
            padding: 24px;
            color: #e0e0e0;
            font-family: Arial, sans-serif;
            direction: rtl;
            display: flex;
            flex-direction: column;
            align-items: center;
        }

        /* ===== TOOLBAR ===== */
        .dcd-toolbar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            width: 100%;
            background: #1e1e1e;
            border: 1px solid #333;
            border-radius: 10px;
            padding: 12px 20px;
            margin-bottom: 28px;
            direction: ltr;
        }
        .dcd-toolbar-title {
            font-size: 18px;
            font-weight: bold;
            color: #fff;
            display: flex;
            align-items: center;
            gap: 10px;
        }
        .dcd-toolbar-title i {
            color: #a78bfa;
            font-size: 20px;
        }

        /* ===== NAV BUTTON ===== */
        .dcd-nav-btn {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 8px 16px;
            background: #320F5B;
            border: 1px solid #7c3aed;
            border-radius: 8px;
            color: #fff;
            font-size: 13px;
            cursor: pointer;
            transition: all 0.2s;
            white-space: nowrap;
        }
        .dcd-nav-btn:hover {
            background: #4a1a8c;
            border-color: #a78bfa;
        }
        .dcd-nav-btn i { color: #d8b4fe; }

        /* ===== CONTENT ===== */
        .dcd-content { width: 100%; }

        /* גריד של 3 עמודות */
        .dcd-wrapper .datacenter-buttons {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 28px;
            width: 100%;
            margin-bottom: 20px;
        }

        /* כרטיסים גדולים */
        .dcd-wrapper .datacenter-button {
            width: 100%;
            min-height: 340px;
            display: flex;
            flex-direction: column;
            justify-content: flex-start;
            align-items: center;
            padding: 28px;
            font-size: 20px;
            border-radius: 18px;
        }

        /* אייקון */
        .dcd-wrapper .datacenter-button i.fa-server {
            font-size: 44px;
        }

        /* תמונה */
        .dcd-wrapper .button-image {
            width: 100%;
            height: 220px;
            max-width: none;
            object-fit: cover;
            margin-top: auto;
        }

        @media (max-width: 1200px) {
            .dcd-wrapper .datacenter-buttons {
                grid-template-columns: repeat(2, 1fr);
            }
        }
        @media (max-width: 768px) {
            .dcd-wrapper .datacenter-buttons {
                grid-template-columns: 1fr;
            }
        }

        /* *** תיקון: id חדש *** */
        #customRoomButtons {
            display: contents;
        }

        .dcd-wrapper .datacenter-button:hover {
            background: #2a1a3e;
            border-color: #7c3aed;
            transform: translateY(-6px);
            box-shadow: 0 12px 32px rgba(124,58,237,0.3);
            color: #fff;
        }

        /* תמונת חדר מותאם - תואמת לתמונות PT/RG */
        .dcd-wrapper .room-card-image,
        .dcd-wrapper .custom-room-open .room-card-image {
            width: 100%;
            height: 220px !important;
            max-height: 220px !important;
            object-fit: cover;
            border-radius: 6px;
            margin-top: auto;
            display: block;
        }

        /* כפתורי חדרים מותאמים - תואמים לסגנון datacenter-button */
        .dcd-wrapper .custom-room-card {
            display: flex;
            flex-direction: column;
        }

        .dcd-wrapper .custom-room-open {
            min-height: 340px;
            width: 100%;
            display: flex;
            flex-direction: column;
            justify-content: flex-start;
            align-items: center;
            padding: 28px;
            font-size: 20px;
            border-radius: 18px;
            flex: 1;
        }

        /* ===== LIGHT MODE ===== */
        [data-theme="light"] .dcd-wrapper {
            background: #f0f2f5;
            color: #1a1a2e;
        }
        [data-theme="light"] .dcd-toolbar {
            background: #fff;
            border-color: #ddd;
        }
        [data-theme="light"] .dcd-toolbar-title { color: #1a1a2e; }
        [data-theme="light"] .dcd-nav-btn {
            background: #4a1a8c;
            border-color: #6a2aac;
        }
        [data-theme="light"] .dcd-nav-btn:hover { background: #6d28d9; }
        [data-theme="light"] .dcd-wrapper .datacenter-button {
            background: #fff;
            border-color: #ddd;
            color: #1a1a2e;
        }
        [data-theme="light"] .dcd-wrapper .datacenter-button:hover {
            background: #ede9fe;
            border-color: #7c3aed;
            color: #1a1a2e;
        }
        `;
        document.head.appendChild(style);
    }
}
