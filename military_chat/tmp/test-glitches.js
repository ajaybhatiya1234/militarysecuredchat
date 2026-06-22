// Comprehensive test to find glitches
const puppeteer = require('puppeteer');

async function check(label, fn) {
    try {
        const r = await fn();
        console.log(`✓ ${label}${r ? ': ' + r : ''}`);
        return true;
    } catch (e) {
        console.log(`✗ ${label}: ${e.message}`);
        return false;
    }
}

async function setupPage(browser, name, room = 'glitchtest', pw = 'testpw1234') {
    const page = await browser.newPage();
    page.on('pageerror', e => console.log(`[${name} ERR]`, e.message));
    page.on('console', m => {
        if (m.type() === 'error') console.log(`[${name} CONS-ERR]`, m.text());
    });
    await page.goto('http://localhost:8765/', { timeout: 60000 });
    await page.waitForSelector('#usernameInput', { timeout: 60000 });
    await page.type('#usernameInput', name);
    await page.type('#roomInput', room);
    await page.type('#passwordInput', pw);
    await page.click('#enterBtn');
    await page.waitForSelector('#chatScreen.active', { timeout: 60000 });
    return page;
}

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    console.log('=== Test 1: Mobile menu button click handler ===');
    const p1 = await setupPage(browser, 'Alice');
    await new Promise(r => setTimeout(r, 3000));
    const hasMobileHandler = await p1.evaluate(() => {
        const btn = document.getElementById('mobileMenuBtn');
        if (!btn) return 'no button';
        // Try to see if any listeners are attached (we can't directly, but we can try clicking)
        const sidebar = document.querySelector('.sidebar');
        const wasOpen = sidebar.classList.contains('open');
        btn.click();
        const isOpen = sidebar.classList.contains('open');
        return wasOpen === isOpen ? 'click does nothing' : 'click toggles sidebar';
    });
    console.log(`Mobile menu: ${hasMobileHandler}`);

    console.log('\n=== Test 2: Send button enables/disables ===');
    await check('Initial send disabled', async () => {
        const disabled = await p1.$eval('#sendBtn', e => e.disabled);
        if (disabled) return 'correctly disabled';
        throw new Error('should be disabled with empty input');
    });
    
    await check('Send enables after typing', async () => {
        await p1.focus('#msgInput');
        await p1.type('#msgInput', 'hello');
        await p1.waitForFunction(() => !document.getElementById('sendBtn').disabled, { timeout: 3000 });
        return 'enabled';
    });
    
    await check('Send disables after sending', async () => {
        await p1.click('#sendBtn');
        await new Promise(r => setTimeout(r, 1000));
        const disabled = await p1.$eval('#sendBtn', e => e.disabled);
        const inputVal = await p1.$eval('#msgInput', e => e.value);
        if (inputVal === '' && disabled) return 'cleared & disabled';
        throw new Error(`input="${inputVal}", disabled=${disabled}`);
    });

    console.log('\n=== Test 3: Connection status updates ===');
    await new Promise(r => setTimeout(r, 5000));
    const connState = await p1.evaluate(() => ({
        conn: document.getElementById('connStatus')?.textContent.trim(),
        peerId: document.getElementById('myPeerId')?.textContent.trim(),
        role: document.getElementById('myRole')?.textContent.trim(),
    }));
    console.log('Alice conn state:', JSON.stringify(connState));

    console.log('\n=== Test 4: Auto-destruct toggle ===');
    await check('Auto-destruct toggle works', async () => {
        const before = await p1.$eval('#autoDestructCheck', e => e.checked);
        await p1.click('#destructToggle label');
        await new Promise(r => setTimeout(r, 200));
        const after = await p1.$eval('#autoDestructCheck', e => e.checked);
        if (before !== after) return `toggled to ${after}`;
        throw new Error('did not toggle');
    });

    console.log('\n=== Test 5: Image preview modal opens and closes ===');
    await check('Modal opens when image selected', async () => {
        const fileChooserPromise = p1.waitForFileChooser();
        await p1.click('#attachBtn');
        const fileChooser = await fileChooserPromise;
        // Create a small test image
        const buf = Buffer.from([
            0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
            0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xFF, 0xDB, 0x00, 0x43,
            0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
            0x09, 0x08, 0x0A, 0x0C, 0x14, 0x0D, 0x0C, 0x0B, 0x0B, 0x0C, 0x19, 0x12,
            0x13, 0x0F, 0x14, 0x1D, 0x1A, 0x1F, 0x1E, 0x1D, 0x1A, 0x1C, 0x1C, 0x20,
            0x24, 0x2E, 0x27, 0x20, 0x22, 0x2C, 0x23, 0x1C, 0x1C, 0x28, 0x37, 0x29,
            0x2C, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1F, 0x27, 0x39, 0x3D, 0x38, 0x32,
            0x3C, 0x2E, 0x33, 0x34, 0x32, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x01,
            0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xFF, 0xC4, 0x00, 0x1F, 0x00, 0x00,
            0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
            0x09, 0x0A, 0x0B, 0xFF, 0xC4, 0x00, 0xB5, 0x10, 0x00, 0x02, 0x01, 0x03,
            0x03, 0x02, 0x04, 0x03, 0x05, 0x05, 0x04, 0x04, 0x00, 0x00, 0x01, 0x7D,
            0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06,
            0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xA1, 0x08,
            0x23, 0x42, 0xB1, 0xC1, 0x15, 0x52, 0xD1, 0xF0, 0x24, 0x33, 0x62, 0x72,
            0x82, 0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00, 0xFB,
            0xD0, 0xFF, 0xD9
        ]);
        await fileChooser.accept([{
            name: 'test.jpg',
            mimeType: 'image/jpeg',
            buffer: buf,
        }]);
        await new Promise(r => setTimeout(r, 500));
        const isVisible = await p1.$eval('#imagePreviewModal', e => !e.classList.contains('hidden'));
        if (isVisible) return 'opened';
        throw new Error('did not open');
    });
    
    await check('Modal closes on Cancel', async () => {
        await p1.click('#imagePreviewModal .modal-close');
        await new Promise(r => setTimeout(r, 300));
        const isHidden = await p1.$eval('#imagePreviewModal', e => e.classList.contains('hidden'));
        if (isHidden) return 'closed';
        throw new Error('did not close');
    });

    console.log('\n=== Test 6: Empty/whitespace message handling ===');
    await check('Empty message does nothing', async () => {
        await p1.focus('#msgInput');
        await p1.type('#msgInput', '   ');
        const disabled = await p1.$eval('#sendBtn', e => e.disabled);
        // Should still be disabled because value is whitespace
        if (disabled) return 'send disabled for whitespace';
        throw new Error('send enabled for whitespace-only input');
    });

    console.log('\n=== Test 7: Multiple messages dont concatenate ===');
    await check('Messages sent separately', async () => {
        await p1.evaluate(() => {
            const i = document.getElementById('msgInput');
            i.value = '';
            i.dispatchEvent(new Event('input'));
        });
        // Send 3 messages via clicks
        for (const txt of ['MSG1', 'MSG2', 'MSG3']) {
            await p1.evaluate((t) => {
                const i = document.getElementById('msgInput');
                const b = document.getElementById('sendBtn');
                i.value = t;
                i.dispatchEvent(new Event('input'));
                b.click();
            }, txt);
            await new Promise(r => setTimeout(r, 800));
        }
        const msgs = await p1.$$eval('.chat-msg', els => els.map(e => e.querySelector('.msg-text')?.textContent || ''));
        const last3 = msgs.slice(-3);
        if (last3.length === 3 && last3[0] === 'MSG1' && last3[1] === 'MSG2' && last3[2] === 'MSG3') {
            return '3 separate messages';
        }
        throw new Error(`Got: ${JSON.stringify(last3)}`);
    });

    console.log('\n=== Test 8: Participant count accuracy ===');
    await check('Alice sees at least 1 (herself)', async () => {
        const count = await p1.$eval('#participantCount', e => parseInt(e.textContent));
        if (count >= 1) return `${count} participants`;
        throw new Error(`count=${count}`);
    });

    console.log('\n=== Test 9: Verify code consistency ===');
    await check('Verify code is 6 chars', async () => {
        const code = await p1.$eval('#verifyCode', e => e.textContent);
        if (/^[A-Z0-9]{6}$/.test(code)) return code;
        throw new Error(`Invalid code format: ${code}`);
    });

    console.log('\n=== Test 10: Leave button works ===');
    await check('Leave returns to login', async () => {
        await p1.click('#leaveBtn');
        await new Promise(r => setTimeout(r, 1000));
        const onLogin = await p1.evaluate(() => 
            document.getElementById('loginScreen').style.display !== 'none' &&
            !document.getElementById('chatScreen').classList.contains('active')
        );
        if (onLogin) return 'returned to login';
        throw new Error('did not return to login');
    });

    await browser.close();
    console.log('\n=== Done ===');
})().catch(err => {
    console.error('TEST FAILED:', err.message);
    process.exit(1);
});
