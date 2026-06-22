const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('pageerror', e => console.log('[ERR]', e.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    
    // Wait extra time for init to fully run
    await new Promise(r => setTimeout(r, 2000));
    
    // Check if DOMContentLoaded fired
    const initRan = await page.evaluate(() => {
        return {
            readyState: document.readyState,
            DCLFired: document.readyState !== 'loading',
            auditCount: document.querySelectorAll('.audit-entry').length,
            lastAudit: document.querySelector('.audit-entry')?.textContent.trim(),
        };
    });
    console.log('After load + 2s:', JSON.stringify(initRan));
    
    // Now type and click
    await page.type('#usernameInput', 'A');
    await page.type('#roomInput', 'roomAttach');
    await page.type('#passwordInput', 'p1234');
    
    console.log('About to click...');
    await page.click('#enterBtn');
    
    await new Promise(r => setTimeout(r, 5000));
    
    const after = await page.evaluate(() => ({
        chatActive: document.getElementById('chatScreen').classList.contains('active'),
        auditCount: document.querySelectorAll('.audit-entry').length,
    }));
    console.log('After click:', JSON.stringify(after));
    
    await browser.close();
})().catch(err => console.error(err.message));
