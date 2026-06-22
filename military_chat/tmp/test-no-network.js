const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
    page.on('pageerror', err => console.log('[ERR]', err.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    
    // Set values and submit form
    await page.evaluate(() => {
        document.getElementById('usernameInput').value = 'A';
        document.getElementById('roomInput').value = 'r';
        document.getElementById('passwordInput').value = 'p1234';
        // Submit form
        document.getElementById('loginForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    });
    
    console.log('Submitted form');
    
    // Wait for chat screen
    try {
        await page.waitForSelector('#chatScreen.active', { timeout: 30000 });
        console.log('Chat screen active');
    } catch (e) {
        console.log('Chat screen NOT active, checking state...');
        const state = await page.evaluate(() => ({
            loginDisplay: document.getElementById('loginScreen').style.display,
            chatActive: document.getElementById('chatScreen').classList.contains('active'),
            errorToast: document.querySelectorAll('.toast-error').length,
            warnings: [...document.querySelectorAll('.audit-entry')].map(e => e.textContent),
        }));
        console.log('State:', JSON.stringify(state, null, 2));
    }
    
    await browser.close();
})().catch(err => console.error('ERROR:', err.message));
