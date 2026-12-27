import { HttpPayPalGateway } from './paypal.gateway';

describe('HttpPayPalGateway', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sees refunds, and chargebacks that leave the status alone', async () => {
    const statusOf = (capture: object) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation((url) =>
          Promise.resolve(
            Response.json(
              (url as string).endsWith('/v1/oauth2/token')
                ? { access_token: 't', expires_in: 3600 }
                : capture,
            ),
          ),
        );
      return new HttpPayPalGateway({
        clientId: 'id',
        clientSecret: 'secret',
        environment: 'sandbox',
        webhookId: null,
      }).captureStatus('CAP-1');
    };
    expect(await statusOf({ status: 'COMPLETED' })).toBe('COMPLETED');
    expect(await statusOf({ status: 'REFUNDED' })).toBe('REFUNDED');
    expect(
      await statusOf({
        status: 'COMPLETED',
        status_details: { reason: 'CHARGEBACK' },
      }),
    ).toBe('CHARGEBACK');
  });

  it("has PayPal check a message's exact bytes, and believes only SUCCESS", async () => {
    const sent: string[] = [];
    let verdict: string | undefined = 'SUCCESS';
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      if ((url as string).endsWith('/v1/oauth2/token'))
        return Promise.resolve(
          Response.json({ access_token: 't', expires_in: 3600 }),
        );
      sent.push(init!.body as string);
      return Promise.resolve(Response.json({ verification_status: verdict }));
    });
    const raw = '{ "amount": 1.00,  "name": "\\u00e9" }';
    const message = {
      raw,
      authAlgo: 'SHA256withRSA',
      certUrl: 'https://api.paypal.com/cert',
      transmissionId: 'id","webhook_id":"FORGED',
      transmissionSig: 'sig',
      transmissionTime: 'time',
    };
    const gateway = (webhookId: string | null) =>
      new HttpPayPalGateway({
        clientId: 'id',
        clientSecret: 'secret',
        environment: 'sandbox',
        webhookId,
      });
    expect(await gateway('WH-1').isGenuine(message)).toBe(true);
    expect(sent[0]).toContain(`"webhook_event":${raw}}`);
    // A header can't slip in a field of its own.
    expect(JSON.parse(sent[0])).toMatchObject({
      webhook_id: 'WH-1',
      transmission_id: message.transmissionId,
    });
    for (verdict of ['FAILURE', undefined, 'success'])
      expect(await gateway('WH-1').isGenuine(message)).toBe(false);
    expect(await gateway(null).isGenuine(message)).toBe(false);
  });
});
