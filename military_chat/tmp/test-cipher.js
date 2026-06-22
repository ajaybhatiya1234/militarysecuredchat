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

    const page1 = await browser.newPage();
    page1.on('pageerror', err => console.log('[p1 ERR]', err.message));
    page1.on('console', msg => { if (msg.type() === 'error') console.log('[p1 CONS]', msg.text()); });

    const page2 = await browser.newPage();
    page2.on('pageerror', err => console.log('[p2 ERR]', err.message));
    page2.on('console', msg => { if (msg.type() === 'error') console.log('[p2 CONS]', msg.text()); });

    console.log('\n=== Test 1: Alice and Bob join same room ===');
    await loginUser(page1, 'Alice', 'roomA', 'passA123');
    await loginUser(page2, 'Bob', 'roomA', 'passA123');

    await new Promise(r => setTimeout(r, 10000));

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
    console.log(`Verify codes: Alice=${code1}, Bob=${code2} -> ${code1 === code2 ? 'MATCH' : 'MISMATCH'}`);

    console.log('\n=== Test 2: Alice sends, Bob receives ===');
    await sendMessage(page1, 'Hello from Alice!');
    await new Promise(r => setTimeout(r, 4000));

    const msgs1 = await getMessages(page1);
    const msgs2 = await getMessages(page2);
    console.log(`Alice sees: ${msgs1.length} messages`);
    console.log(`Bob   sees: ${msgs2.length} messages`);
    msgs2.forEach(m => console.log(`  Bob msg: ${m.sender}: ${m.text}`));

    const bobGotAlice = msgs2.some(m => m.text.includes('Hello from Alice'));
    console.log(bobGotAlice ? 'PASS: Bob received Alice message' : 'FAIL: Bob did NOT receive');

    console.log('\n=== Test 3: Bob replies, Alice receives ===');
    await sendMessage(page2, 'Hi Alice from Bob!');
    await new Promise(r => setTimeout(r, 4000));

    const msgs1After = await getMessages(page1);
    const msgs2After = await getMessages(page2);
    console.log(`Alice sees: ${msgs1After.length} messages`);
    console.log(`Bob   sees: ${msgs2After.length} messages`);

    const aliceGotBob = msgs1After.some(m => m.text.includes('Hi Alice from Bob'));
    console.log(aliceGotBob ? 'PASS: Alice received Bob reply' : 'FAIL: Alice did NOT receive');

    console.log('\n=== Test 4: Wrong password ===');
    const page3 = await browser.newPage();
    page3.on('pageerror', err => console.log('[p3 ERR]', err.message));
    await page3.goto(APP_URL, { waitUntil: 'networkidle2' });
    await page3.waitForSelector('#usernameInput');
    await page3.type('#usernameInput', 'Eve');
    await page3.type('#roomInput', 'roomA');
    await page3.type('#passwordInput', 'wrongpassword');
    await page3.click('#enterBtn');
    await page3.waitForSelector('#chatScreen.active', { timeout: 15000 });
    await new Promise(r => setTimeout(r, 6000));

    const code3 = await page3.$eval('#verifyCode', el => el.textContent);
    console.log(`Eve verify code: ${code3}`);
    console.log(code3 !== code1 ? 'PASS: Different code for wrong password' : 'FAIL: Same code (bug)');

    console.log('\n=== Test 5: Persistence ===');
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
    const hasOldMsg = msgsReloaded.some(m => m.text.includes('Hello from Alice') || m.text.includes('Hi Alice from Bob'));
    console.log(hasOldMsg ? 'PASS: Historical messages loaded' : 'FAIL: No history');

    await browser.close();
    console.log('\n=== All tests complete ===');
}

test().catch(err => {
    console.error('TEST FAILED:', err);
    process.exit(1);
});
