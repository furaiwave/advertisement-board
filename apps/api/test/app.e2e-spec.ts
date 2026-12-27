import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

/** Response bodies, typed for the fields these tests read. */
const body = <T>(res: { body: unknown }) => res.body as T;
type Coded = { code: string };

/** The start of a real 64×64 PNG: signature plus IHDR, which is all the server reads. */
const PNG = (() => {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(64, 16);
  buf.writeUInt32BE(64, 20);
  return buf;
})();
const ad = {
  title: 'Acme',
  description: '',
  imageUrl: 'https://example.com/logo.png',
  linkUrl: 'https://example.com',
};
const point = '0123012'.padEnd(48, '0');

describe('API (e2e)', () => {
  let app: INestApplication<App>;
  let uploads: string;

  beforeEach(async () => {
    uploads = mkdtempSync(join(tmpdir(), 'board-uploads-'));
    process.env.DB_PATH = ':memory:';
    process.env.UPLOADS_DIR = uploads;
    process.env.ADMIN_TOKEN = 'test-admin-token';
    delete process.env.PAYPAL_CLIENT_ID;
    delete process.env.PAYPAL_CLIENT_SECRET;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    rmSync(uploads, { recursive: true, force: true });
  });

  const http = () => request(app.getHttpServer());
  const login = (password: string) =>
    http()
      .post('/api/admin/login')
      .set('X-Admin-Request', '1')
      .send({ password });
  /** Signs in and answers a function that sends requests with that session. */
  const signIn = async () => {
    const res = await login('test-admin-token').expect(204);
    const cookie = res.get('Set-Cookie')![0];
    const send = (r: request.Test) =>
      r.set('Cookie', cookie.split(';')[0]).set('X-Admin-Request', '1');
    return Object.assign(send, { cookie });
  };

  it('GET /api/ads lists ads under a cell, and rejects a bad cell path', async () => {
    await http().get('/api/ads?under=&depth=12').expect(200).expect([]);
    await http().get('/api/ads?under=9&depth=12').expect(400);
  });

  it('GET /api/config says payments are off without PayPal keys', () => {
    return http().get('/api/config').expect(200).expect({ paypal: null });
  });

  it('POST /api/orders is 503 PAYMENTS_OFF without PayPal keys', () => {
    return http()
      .post('/api/orders')
      .send({ ad, point, amountCents: 200, aspect: 1 })
      .expect(503)
      .expect((res) => expect(body<Coded>(res).code).toBe('PAYMENTS_OFF'));
  });

  it('POST /api/uploads stores a real image and refuses anything else', async () => {
    const res = await http()
      .post('/api/uploads')
      .attach('file', PNG, 'logo.txt')
      .expect(201);
    expect(body<{ url: string }>(res).url).toMatch(
      /^\/api\/uploads\/[0-9a-f-]{36}\.png$/,
    );

    await http()
      .post('/api/uploads')
      .attach('file', Buffer.from('<html></html>'), 'logo.png')
      .expect(415)
      .expect((r) => expect(body<Coded>(r).code).toBe('UPLOAD_TYPE'));
  });

  it('admin endpoints need a session, and only the password opens one', async () => {
    const session = () =>
      http().get('/api/admin/session').set('X-Admin-Request', '1');
    await session().expect(401);
    await session().set('Authorization', 'Bearer test-admin-token').expect(401);
    await session().set('Cookie', 'board_admin=guess').expect(401);
    await login('wrong').expect(401);

    const admin = await signIn();
    expect(admin.cookie).toMatch(/HttpOnly/);
    expect(admin.cookie).toMatch(/SameSite=Strict/);
    expect(admin.cookie).toMatch(/Path=\/api\/admin/);
    expect(admin.cookie).not.toContain('test-admin-token');
    await admin(http().get('/api/admin/session')).expect(200);

    await admin(http().post('/api/admin/logout')).expect(204);
    await admin(http().get('/api/admin/session')).expect(401);
  });

  it('uses a cookie on https that no other subdomain can plant', async () => {
    const https = (r: request.Test) =>
      r.set('X-Forwarded-Proto', 'https').set('X-Admin-Request', '1');
    const res = await https(login('test-admin-token')).expect(204);
    const cookie = res.get('Set-Cookie')![0];
    expect(cookie).toMatch(/^__Host-board_admin=/);
    expect(cookie).toMatch(/; Path=\/;/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).not.toMatch(/Domain/i);
    const pair = cookie.split(';')[0];
    const session = (c: string) =>
      https(http().get('/api/admin/session')).set('Cookie', c);
    await session(pair).expect(200);
    await session(pair.replace('__Host-', '')).expect(401);
    const out = await https(http().post('/api/admin/logout'))
      .set('Cookie', pair)
      .expect(204);
    expect(out.get('Set-Cookie')![0]).toMatch(/^__Host-board_admin=;/);
  });

  it('refuses admin requests another site makes with our cookie', async () => {
    const admin = await signIn();
    const res = await http()
      .get('/api/admin/orders')
      .set('Cookie', admin.cookie.split(';')[0])
      .expect(403);
    expect(body<Coded>(res).code).toBe('ADMIN_FORBIDDEN');
  });

  it('POST /api/uploads refuses extra form fields', async () => {
    await http()
      .post('/api/uploads')
      .field('junk', 'x'.repeat(1000))
      .attach('file', PNG, 'logo.png')
      .expect(400);
  });

  it('an admin can place, edit, hide and delete an ad', async () => {
    const admin = await signIn();
    const logo = await http()
      .post('/api/uploads')
      .attach('file', PNG, 'logo.png')
      .expect(201);
    const imageUrl = body<{ url: string }>(logo).url;
    const refused = await admin(http().post('/api/admin/ads'))
      .send({
        ad: { ...ad, imageUrl: 'https://127.0.0.1/logo.png' },
        point,
        amountCents: 200,
        aspect: 1,
      })
      .expect(422);
    expect(body<Coded>(refused).code).toBe('LOGO_LINK');
    const placed = await admin(http().post('/api/admin/ads'))
      .send({ ad: { ...ad, imageUrl }, point, amountCents: 200, aspect: 1 })
      .expect(201);
    expect(placed.body).toMatchObject({
      title: 'Acme',
      amountCents: 0,
      hidden: false,
    });

    await admin(
      http().patch(`/api/admin/ads/${body<{ id: string }>(placed).id}`),
    )
      .send({ title: 'Acme 2', hidden: true })
      .expect(200);
    await http().get('/api/ads?under=&depth=12').expect(200).expect([]);
    const listed = await admin(
      http().get('/api/admin/ads?status=hidden'),
    ).expect(200);
    expect(listed.body).toMatchObject({
      total: 1,
      items: [{ title: 'Acme 2', hidden: true }],
    });

    await admin(
      http().delete(`/api/admin/ads/${body<{ id: string }>(placed).id}`),
    ).expect(204);
    await admin(
      http().delete(`/api/admin/ads/${body<{ id: string }>(placed).id}`),
    ).expect(404);
    await admin(http().get('/api/admin/orders'))
      .expect(200)
      .expect({ items: [], total: 0 });
  });

  it('POST /api/uploads refuses SVGs with scripts', async () => {
    const res = await http()
      .post('/api/uploads')
      .attach('file', Buffer.from('<svg onload="alert(1)"></svg>'), 'logo.svg')
      .expect(422);
    expect(body<Coded>(res).code).toBe('UPLOAD_UNSAFE');
  });

  it('rate-limits uploads per visitor', async () => {
    for (let i = 0; i < 20; i++)
      await http()
        .post('/api/uploads')
        .attach('file', PNG, 'logo.png')
        .expect(201);
    const res = await http()
      .post('/api/uploads')
      .attach('file', PNG, 'logo.png')
      .expect(429);
    expect(body<Coded>(res).code).toBe('RATE_LIMITED');
  });
});
