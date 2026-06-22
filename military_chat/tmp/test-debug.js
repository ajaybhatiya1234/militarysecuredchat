const puppeteer = require('puppeteer');

const APP_URL = 'http://localhost:8765/';

async function test() {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page = await browser.newPage();
    page.on('pageerror', err => console.log('[PAGE ERROR]', err.message));
    page.on('console', msg => console.log(`[CONSOLE ${msg.type()}]`, msg.text()));
    page.on('requestfailed', req => console.log('[REQ FAILED]', req.url(), req.failure()?.errorText));

    console.log('Loading...');
    await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 20000 });
    console.log('Loaded.');

    await page.waitForSelector('#usernameInput');
    console.log('Login form visible.');

    await page.type('#usernameInput', 'Alice');
    await page.type('#roomInput', 'testroom');
    await page.type('#passwordInput', 'testpass123');
    console.log('Form filled.');

    await page.click('#enterBtn');
    console.log('Clicked enter.');

    await new Promise(r => setTimeout(r, 3000));
    
    const onChat = await page.evaluate(() => {
        const cs = document.getElementById('chatScreen');
        return {
            active: cs.classList.contains('active'),
            visible: cs.style.display !== 'none',
            sessionStart: document.getElementById('sessionStart')?.textContent,
            verifyCode: document.getElementById('verifyCode')?.textContent,
            connStatus: document.getElementById('connStatus')?.textContent,
        };
    });
    console.log('Chat state:', JSON.stringify(onChat, null, 2));

    await new Promise(r => setTimeout(r, 8000));
    
    const finalState = await page.evaluate(() => ({
        connStatus: document.getElementById('connStatus')?.textContent,
        myPeerId: document.getElementById('myPeerId')?.textContent,
        myRole: document.getElementById('myRole')?.textContent,
    }));
    console.log('Final state:', JSON.stringify(finalState, null, 2));

    await browser.close();
}

test().catch(err => {
    console.error('FAILED:', err.message);
    process.exit(1);
});
