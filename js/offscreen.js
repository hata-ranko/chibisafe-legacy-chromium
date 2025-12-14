chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'CROP_IMAGE') {
        cropImage(message.dataUrl, message.coordinates).then(croppedUrl => {
            sendResponse({ dataUrl: croppedUrl });
        });
        return true; // Keep the message channel open for async response
    }
});

async function cropImage(dataUrl, pos) {
    const img = await loadImage(dataUrl);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const resHeight = Math.abs(pos[0].y - pos[1].y);
    const resWidth = Math.abs(pos[0].x - pos[1].x);

    if (resHeight === 0 || resWidth === 0) return dataUrl;

    const posX = Math.min(pos[0].x, pos[1].x);
    const posY = Math.min(pos[0].y, pos[1].y);

    canvas.width = resWidth;
    canvas.height = resHeight;

    // Draw the specific slice of the image to the canvas
    ctx.drawImage(img, posX, posY, resWidth, resHeight, 0, 0, resWidth, resHeight);

    return canvas.toDataURL('image/png');
}

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
    });
}
