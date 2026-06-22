const puppeteer = require('puppeteer');

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    page.on('console', m => console.log(`[${m.type()}]`, m.text()));
    page.on('pageerror', e => console.log('[ERR]', e.message));
    
    await page.goto('http://localhost:8765/');
    await page.waitForSelector('#usernameInput');
    await page.type('#usernameInput', 'Alice');
    await page.type('#roomInput', 'roomMob');
    await page.type('#passwordInput', 'p1234');
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    await new Promise(r => setTimeout(r, 3000));
    
    const result = await page.evaluate(() => {
        const btn = document.getElementById('mobileMenuBtn');
        const sidebar = document.querySelector('.sidebar');
        
        if (!btn) return { error: 'no button' };
        if (!sidebar) return { error: 'no sidebar' };
        
        const before = sidebar.classList.contains('open');
        btn.click();
        const after1 = sidebar.classList.contains('open');
        btn.click();
        const after2 = sidebar.classList.contains('open');
        
        return {
            btnFound: !!btn,
            sidebarFound: !!sidebar,
            btnText: btn.outerHTML.substring(0, 100),
            sidebarClasses: sidebar.className,
            before, after1, after2,
        };
    });
    console.log('Mobile menu test:', JSON.stringify(result, null, 2));
    
    await browser.close();
})().catch(err => console.error(err.message));
