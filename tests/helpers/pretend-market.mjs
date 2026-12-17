// These are synthetic transport fixtures, not game data. Paths and field names
// come from src-tauri/src/market.rs and tests/mock-ipc/actions.vt.jsx.
export const TEST_TOKEN = 'task-109-fake-token';

export function createPretendMarket() {
  const requests = [];
  let order = null;
  return {
    reply(method, path, headers, body = null) {
      if (method === 'GET' && path === '/__admin/requests') {
        return { status: 200, body: structuredClone(requests) };
      }
      let status = 200;
      let result = { data: null };
      if (headers.authorization !== `Bearer ${TEST_TOKEN}` || headers.cookie !== `JWT=${TEST_TOKEN}`) {
        status = 401;
      } else if (method === 'POST' && path === '/v2/order') {
        order = { ...body, id: 'test-order' };
        result.data = order;
      } else if (method === 'GET' && path === '/v2/orders/my') {
        result.data = { sell: order ? [order] : [], buy: [] };
      } else if (order && path === '/v2/order/test-order' && method === 'PATCH') {
        Object.assign(order, body);
      } else if (order && path === '/v2/order/test-order/close' && method === 'POST') {
        order.quantity -= body.quantity;
        if (order.quantity <= 0) order = null;
      } else if (order && path === '/v2/order/test-order' && method === 'DELETE') {
        order = null;
      } else {
        status = 404;
      }
      // Never keep a credential, even if a caller accidentally supplies one.
      requests.push(structuredClone({ method, path, body, status,
        testAuthorization: headers.authorization === `Bearer ${TEST_TOKEN}`,
        testCookie: headers.cookie === `JWT=${TEST_TOKEN}`,
        platform: headers.platform, language: headers.language,
        crossplay: headers.crossplay, userAgent: headers['user-agent'] }));
      return { status, body: structuredClone(result) };
    },
  };
}
