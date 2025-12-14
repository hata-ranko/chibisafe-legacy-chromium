/* global browser */
const $ = el => document.getElementById(el);

document.addEventListener('DOMContentLoaded', async () => {
	// Get storage
	const storage = await browser.storage.local.get({
		domain: '',
		token: '',
		autoCopyUrl: false,
	});

	// Set values
	for (const key in storage) {
		const el = $(key);
		if (el) {
			if (el.type === 'checkbox') {
				el.checked = storage[key];
			} else {
				el.value = storage[key];
			}
		}
	}

	// Validate url
	$('domain').addEventListener('blur', function() {
		if (!this.value) return;
		try {
			const url = new URL(this.value);
			this.value = url.origin;
		} catch (err) {
			return alert('Not a valid domain!');
		}
	});

	// Save settings
	$('save').addEventListener('click', () => {
		const domain = $('domain').value;
		const token = $('token').value;
		const autoCopyUrl = $('autoCopyUrl').checked;

		if (!domain) {
			return alert('chibisafe domain is required!');
		}

		browser.storage.local.set({ domain, token, autoCopyUrl }).then(async () => {
			// FIX: Send message to background script to reload config
			await browser.runtime.sendMessage({ type: 'updateConfig' });

			// FIX: Create notification directly here instead of using background page object
			browser.notifications.create({
				type: 'basic',
				iconUrl: '/images/logo-128x128.png',
				title: 'chibisafe',
				message: 'Settings Saved!'
			});

		}).catch(console.error);
	});
});
