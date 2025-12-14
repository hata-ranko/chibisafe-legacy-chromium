/* global browser, chrome */

const Helpers = {
    mimetypes: {
        'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
        'image/bmp': '.bmp', 'image/x-icon': '.ico', 'video/mp4': '.mp4',
        'video/webm': '.webm', 'video/quicktime': '.mov', 'audio/mp4': '.mp4a',
        'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/x-aac': '.aac',
        'audio/x-wav': '.wav',
    },

    fileExt(mimetype) {
        return this.mimetypes[mimetype] || `.${mimetype.split('/')[1]}`;
    },

    versionCompare(a, b) {
        const pa = a.split('.');
        const pb = b.split('.');
        for (let i = 0; i < 3; i++) {
            const na = Number(pa[i]);
            const nb = Number(pb[i]);
            if (na > nb) return true;
            if (nb > na) return false;
            if (!isNaN(na) && isNaN(nb)) return true;
            if (isNaN(na) && !isNaN(nb)) return false;
        }
        return true;
    },

    async copyText(text) {
        try {
            const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
            if (tab) {
                await browser.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: (textToCopy) => {
                        const input = document.createElement('textarea');
                        document.body.appendChild(input);
                        input.value = textToCopy;
                        input.select();
                        document.execCommand('Copy');
                        input.remove();
                    },
                    args: [text]
                });
            }
        } catch (e) {
            console.error("Clipboard copy failed", e);
        }
    }
};

const Notifications = {
    create(options, callback) {
        const id = 'notif_' + Date.now();

        // --- FIX 1: Get absolute path for the icon ---
        // This solves the "Unable to download all specified images" error
        const iconPath = chrome.runtime.getURL('images/logo-128x128.png');

        const conf = Object.assign({
            type: 'basic',
            title: 'chibisafe',
            silent: true,
            iconUrl: iconPath,
        }, options);

        // Remove legacy Firefox keys
        delete conf.requireInteraction;

        if (options.buttons && callback) {
            this.callbacks[id] = callback;
        }

        browser.notifications.create(id, conf);
        return {
            id,
            update: (newOpts) => browser.notifications.create(id, Object.assign(conf, newOpts)),
            clear: (timeout = 0) => setTimeout(() => browser.notifications.clear(id), timeout)
        };
    },
    callbacks: {}
};

browser.notifications.onButtonClicked.addListener((id, index) => {
    if (Notifications.callbacks[id]) {
        Notifications.callbacks[id](index);
        browser.notifications.clear(id);
        delete Notifications.callbacks[id];
    }
});

class ChibisafeUploader {
    constructor() {
        this.version = '1.0.0';
        this.config = {};
        this.contexts = ['image', 'video', 'audio'];
        this.init();
    }

    async init() {
        this.config = await browser.storage.local.get({
            domain: '',
            panelURL: '/dashboard',
            token: '',
            lastAlbum: null,
            autoCopyUrl: false,
        });

        if (this.config.domain) {
            await this.versionCheck();
            this.createContextMenus();
        }
    }

    async updateConfig() {
        await this.init();
        console.log("Configuration reloaded");
    }

    async apiRequest(endpoint, method = 'GET', data = null, headers = {}) {
        if (!this.config.domain) throw new Error("No Domain Configured");

        const url = endpoint.startsWith('http') ? endpoint : `${this.config.domain}${endpoint}`;

        const defaultHeaders = {
            'accept': 'application/vnd.chibisafe.json, application/vnd.lolisafe.json',
        };
        if (this.config.token) defaultHeaders['token'] = this.config.token;

        const config = {
            method,
            headers: { ...defaultHeaders, ...headers }
        };

        if (data) config.body = data;

        const response = await fetch(url, config);
        const json = await response.json();
        return { data: json, status: response.status, ok: response.ok };
    }

    async versionCheck() {
        try {
            const res = await this.apiRequest('/api/version');
            this.version = res.data.version;
        } catch (error) {
            this.version = '1.0.0';
        }
    }

    async createContextMenus() {
        browser.contextMenus.removeAll();
        if (!this.config.domain) return;

        const parentId = browser.contextMenus.create({
            title: 'chibisafe',
            contexts: ['all'],
            id: 'parent_menu'
        });

        browser.contextMenus.create({ title: 'Send to safe', parentId: parentId, contexts: this.contexts, id: 'ctx_send_safe' });
        browser.contextMenus.create({ title: 'Screenshot page', parentId: parentId, contexts: ['page'], id: 'ctx_screenshot_page' });
        browser.contextMenus.create({ title: 'Screenshot selection', parentId: parentId, contexts: ['page'], id: 'ctx_screenshot_selection' });

        browser.contextMenus.onClicked.addListener((info, tab) => {
            if (info.menuItemId === 'parent_menu') {
                browser.tabs.create({ url: this.config.domain + this.config.panelURL });
            } else if (info.menuItemId === 'ctx_send_safe') {
                this.uploadFile(info.srcUrl, info.pageUrl);
            } else if (info.menuItemId === 'ctx_screenshot_page') {
                this.handleScreenshotPage();
            } else if (info.menuItemId === 'ctx_screenshot_selection') {
                this.handleScreenshotSelection(tab);
            }
        });
    }

    handleScreenshotPage() {
        browser.tabs.captureVisibleTab({ format: 'png' }).then(dataUrl => {
            fetch(dataUrl)
            .then(res => res.blob())
            .then(blob => this.uploadScreenshot(blob));
        });
    }

    async handleScreenshotSelection(tab) {
        try {
            await browser.scripting.insertCSS({ target: { tabId: tab.id }, files: ['css/content.css'] });
            await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['js/browser-polyfill.min.js', 'js/content.js'] });
            browser.tabs.sendMessage(tab.id, 'select');
        } catch (err) {
            console.error("Failed to inject script", err);
        }
    }

    async uploadFile(url, pageURL, albumID, albumName) {
        const notif = Notifications.create({ message: 'Uploading...' });

        try {
            const fileResp = await fetch(url);
            const blob = await fileResp.blob();
            const ext = Helpers.fileExt(blob.type);

            const formData = new FormData();
            formData.append('files[]', blob, `upload${ext}`);

            const headers = {};
            let endpoint = '/api/upload';

            if (albumID && this.config.token) {
                if (Helpers.versionCompare(this.version, '4.0.0')) {
                    headers.albumid = albumID;
                } else {
                    endpoint = `${endpoint}/${albumID}`;
                }
            }

            const res = await this.apiRequest(endpoint, 'POST', formData, headers);
            this.handleUploadResponse(res, notif, url);

        } catch (error) {
            console.error(error);
            notif.update({ message: 'Error: ' + error.toString() });
        }
    }

    async uploadScreenshot(blob) {
        const notif = Notifications.create({ message: 'Uploading Screenshot...' });
        const formData = new FormData();
        formData.append('files[]', blob, 'screenshot.png');

        try {
            const res = await this.apiRequest('/api/upload', 'POST', formData);
            this.handleUploadResponse(res, notif, 'Screenshot');
        } catch (error) {
            notif.update({ message: 'Error: ' + error.toString() });
        }
    }

    handleUploadResponse(res, notif, originalContext) {
        // --- FIX 2: Smart response handling for missing version ---
        let file = res.data;

        // If the response wraps the file in a 'files' array (Legacy v3/v4 style), grab the first one.
        if (res.data.files && Array.isArray(res.data.files) && res.data.files.length > 0) {
            file = res.data.files[0];
        }

        // Check if we found a valid URL in either format
        if (file && file.url) {
            const buttons = [{ title: 'Copy URL' }];
            notif.update({
                message: 'Upload Complete!',
                contextMessage: file.url,
                buttons: buttons
            });

            if (this.config.autoCopyUrl) {
                Helpers.copyText(file.url);
            }

        } else {
            console.error("Upload failed or unexpected response:", res.data);
            notif.update({
                message: res.data.description || res.data.message || 'Upload Failed',
                contextMessage: originalContext
            });
        }
    }
}

const uploader = new ChibisafeUploader();

async function setupOffscreenDocument(path) {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
        url: path,
        reasons: ['BLOBS'],
        justification: 'Crop screenshot',
    });
}

async function cropImageViaOffscreen(dataUrl, coordinates) {
    await setupOffscreenDocument('js/offscreen.html');

    const response = await chrome.runtime.sendMessage({
        type: 'CROP_IMAGE',
        dataUrl,
        coordinates
    });

    return response.dataUrl;
}

browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'updateConfig') {
        uploader.updateConfig();
        return;
    }

    if ('coordinates' in request) {
        const pos = request.coordinates;
        browser.tabs.captureVisibleTab({ format: 'png' }).then(async (dataUrl) => {
            try {
                const croppedDataUrl = await cropImageViaOffscreen(dataUrl, pos);
                const res = await fetch(croppedDataUrl);
                const blob = await res.blob();
                uploader.uploadScreenshot(blob);
            } catch (err) {
                console.error("Cropping/Upload failed", err);
            }
        });
        return true;
    }
});
