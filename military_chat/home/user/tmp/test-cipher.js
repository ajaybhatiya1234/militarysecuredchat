// Test the CIPHER app end-to-end in headless browsers
const puppeteer = require('puppeteer');

const APP_URL = 'http://localhost:8765/';

async function waitForEnabled(page, selector, timeout = 5000) {
    await page.waitForFunction(
        (sel) => {
            const el = document.querySelector(sel);
            return el && !el.disabled;
        },
        { timeout },
        selector
    );
}

async function loginUser(page, username, room, password) {
    await page.goto(APP_URL, { waitUntil: 'networkidle2' });
    await page.waitForSelector('#usernameInput', { timeout: 10000 });
    await page.type('#usernameInput', username);
    await page.type('#roomInput', room);
    await page.type('#passwordInput', password);
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 15000 });
}

async function sendMessage(page, text) {
    await page.type('#msgInput', text);
    await waitForEnabled(page, '#sendBtn');
    await page.click('#sendBtn');
}

async function getMessages(page) {
    return page.$$eval('.chat-msg', (els) =>
        els.map((e) => ({
            text: e.querySelector('.msg-text')?.textContent || '',
            sender: e.querySelector('.msg-sender')?.textContent || '(self)',
            sent: e.classList.contains('sent'),
        }))
    );
}

async function getConnStatus(page) {
    return page.$eval('#connStatus', el => el.textContent.trim());
}

async function getParticipants(page) {
    return page.$eval('#participantCount', el => el.textContent);
}

async function test() {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const log = (page, msg) => console.log(`[${page}]`, msg);

    const page1 = await browser.newPage();
    page1.on('pageerror', err => log('p1 ERR', err.message));
    page1.on('console', msg => { if (msg.type() === 'error') log('p1 CONS', msg.text()); });

    const page2 = await browser.newPage();
    page2.on('pageerror', err => log('p2 ERR', err.message));
    page2.on('console', msg => { if (msg.type() === 'error') log('p2 CONS', msg.text()); });

    console.log('\n=== Test 1: Alice and Bob join same room ===');
    await loginUser(page1, 'Alice', 'roomA', 'passA123');
    await loginUser(page2, 'Bob', 'roomA', 'passA123');

    // Wait for connection
    await new Promise(r => setTimeout(r, 8000));

    const status1 = await getConnStatus(page1);
    const status2 = await getConnStatus(page2);
    console.log(`Alice connection: "${status1}"`);
    console.log(`Bob   connection: "${status2}"`);

    const part1 = await getParticipants(page1);
    const part2 = await getParticipants(page2);
    console.log(`Alice sees ${part1} participants`);
    console.log(`Bob   sees ${part2} participants`);

    const code1 = await page1.$eval('#verifyCode', el => el.textContent);
    const code2 = await page2.$eval('#verifyCode', el => el.textContent);
    console.log(`Verify codes: Alice=${code1}, Bob=${code2} → ${code1 === code2 ? '✓ match' : '✗ MISMATCH'}`);

    console.log('\n=== Test 2: Alice sends, Bob receives ===');
    await sendMessage(page1, 'Hello from Alice! 👋');
    await new Promise(r => setTimeout(r, 4000));

    const msgs1 = await getMessages(page1);
    const msgs2 = await getMessages(page2);
    console.log(`Alice sees: ${JSON.stringify(msgs1)}`);
    console.log(`Bob   sees: ${JSON.stringify(msgs2)}`);

    const bobGotAlice = msgs2.some(m => m.text.includes('Hello from Alice'));
    console.log(bobGotAlice ? '✓ Bob received Alice\'s message' : '✗ Bob did NOT receive');

    console.log('\n=== Test 3: Bob replies, Alice receives ===');
    await sendMessage(page2, 'Hi Alice! This is Bob 🚀');
    await new Promise(r => setTimeout(r, 4000));

    const msgs1After = await getMessages(page1);
    const msgs2After = await getMessages(page2);
    console.log(`Alice sees: ${JSON.stringify(msgs1After)}`);
    console.log(`Bob   sees: ${JSON.stringify(msgs2After)}`);

    const aliceGotBob = msgs1After.some(m => m.text.includes('This is Bob'));
    console.log(aliceGotBob ? '✓ Alice received Bob\'s reply' : '✗ Alice did NOT receive');

    console.log('\n=== Test 4: Wrong password rejection ===');
    const page3 = await browser.newPage();
    page3.on('pageerror', err => log('p3 ERR', err.message));
    await page3.goto(APP_URL, { waitUntil: 'networkidle2' });
    await page3.waitForSelector('#usernameInput');
    await page3.type('#usernameInput', 'Eve');
    await page3.type('#roomInput', 'roomA');
    await page3.type('#passwordInput', 'wrongpassword');
    await page3.click('#enterBtn');
    await page3.waitForSelector('#chatScreen.active', { timeout: 15000 });

    await new Promise(r => setTimeout(r, 6000));

    const code3 = await page3.$eval('#verifyCode', el => el.textContent);
    console.log(`Eve verify code: ${code3} (should be different from Alice/Bob)`);
    console.log(code3 !== code1 ? '✓ Different code for wrong password' : '✗ Same code (bug)');

    const part3 = await getParticipants(page3);
    console.log(`Eve sees ${part3} participants`);

    console.log('\n=== Test 5: Persistence — page reload ===');
    await page1.reload({ waitUntil: 'networkidle2' });
    await page1.waitForSelector('#usernameInput');
    await page1.type('#usernameInput', 'Alice2');
    await page1.type('#roomInput', 'roomA');
    await page1.type('#passwordInput', 'passA123');
    await page1.click('#enterBtn');
    await page1.waitForSelector('#chatScreen.active', { timeout: 15000 });
    await new Promise(r => setTimeout(r, 5000));

    const msgsReloaded = await getMessages(page1);
    console.log(`Alice (reloaded) sees ${msgsReloaded.length} historical messages`);
    const hasOldMsg = msgsReloaded.some(m => m.text.includes('Hello from Alice') || m.text.includes('This is Bob'));
    console.log(hasOldMsg ? '✓ Historical messages loaded from IndexedDB' : '✗ No history (bug)');

    await browser.close();
    console.log('\n=== All tests complete ===');
}

test().catch(err => {
    console.error('TEST FAILED:', err);
    process.exit(1);
});
