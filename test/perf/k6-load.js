import http from 'k6/http';
import { check, group, sleep } from 'k6';

/**
 * SevaNest k6 Load Test
 *
 * Profiles:
 *   - PROFILE=100vus    : 100 concurrent virtual users (30s ramp, 2m hold, 20s ramp-down)
 *   - PROFILE=daily300  : 300 daily users / 45 concurrent virtual users (30s ramp, 3m hold, 20s ramp-down)
 *
 * Run via Docker Desktop (from repo root):
 *   docker run --rm -i grafana/k6 run -e BASE_URL=http://host.docker.internal:3000 -e PROFILE=100vus - < test/perf/k6-load.js
 *   docker run --rm -i grafana/k6 run -e BASE_URL=http://host.docker.internal:3000 -e PROFILE=daily300 -e CUSTOMER_TOKEN=<jwt> - < test/perf/k6-load.js
 */

const BASE_URL = (__ENV.BASE_URL || 'http://host.docker.internal:3000').replace(/\/+$/, '');
const PROFILE = __ENV.PROFILE || '100vus';
const CUSTOMER_TOKEN = __ENV.CUSTOMER_TOKEN || '';

const STAGES =
  PROFILE === 'daily300'
    ? [
        { duration: '30s', target: 45 },
        { duration: '3m', target: 45 },
        { duration: '20s', target: 0 },
      ]
    : [
        { duration: '30s', target: 100 },
        { duration: '2m', target: 100 },
        { duration: '20s', target: 0 },
      ];

export const options = {
  stages: STAGES,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800', 'p(99)<1500'],
  },
};

export function setup() {
  const authParams = CUSTOMER_TOKEN
    ? { headers: { Authorization: `Bearer ${CUSTOMER_TOKEN}` } }
    : {};
  const catRes = http.get(`${BASE_URL}/api/v1/service-categories`, authParams);
  const areaRes = http.get(`${BASE_URL}/api/v1/service-areas`, authParams);

  let categoryCode = 'HOUSE_MAID';
  let areaId = '';

  if (catRes.status === 200) {
    try {
      const cats = catRes.json();
      if (Array.isArray(cats) && cats.length > 0 && cats[0].code) {
        categoryCode = cats[0].code;
      }
    } catch (_) {
      // keep default
    }
  }

  if (areaRes.status === 200) {
    try {
      const areas = areaRes.json();
      if (Array.isArray(areas) && areas.length > 0 && areas[0].id) {
        areaId = areas[0].id;
      }
    } catch (_) {
      // leave empty
    }
  }

  return { categoryCode, areaId };
}

export default function (data) {
  group('public-endpoints', () => {
    const ready = http.get(`${BASE_URL}/health/ready`);
    check(ready, { 'health/ready 200': (r) => r.status === 200 });

    // app-config has Cache-Control: max-age=60 and a 300/min/IP throttle; fetch on cold start (~1 in 20 iterations).
    if (__ITER === 0) {
      const cfg = http.get(`${BASE_URL}/api/v1/app-config`);
      check(cfg, { 'app-config 200': (r) => r.status === 200 });
    }
  });

  if (CUSTOMER_TOKEN) {
    const params = {
      headers: {
        Authorization: `Bearer ${CUSTOMER_TOKEN}`,
      },
    };

    group('customer-authenticated-flow', () => {
      const cats = http.get(`${BASE_URL}/api/v1/service-categories`, params);
      check(cats, { 'service-categories 200': (r) => r.status === 200 });

      const areas = http.get(`${BASE_URL}/api/v1/service-areas`, params);
      check(areas, { 'service-areas 200': (r) => r.status === 200 });

      const me = http.get(`${BASE_URL}/api/v1/customers/me`, params);
      check(me, { 'customers/me 200 or 404': (r) => r.status === 200 || r.status === 404 });

      if (data.areaId) {
        const search = http.get(
          `${BASE_URL}/api/v1/search/workers?category=${encodeURIComponent(data.categoryCode)}&areaId=${encodeURIComponent(data.areaId)}&page=1&limit=20`,
          params,
        );
        check(search, { 'search/workers 200': (r) => r.status === 200 });

        const count = http.get(
          `${BASE_URL}/api/v1/search/workers/count?category=${encodeURIComponent(data.categoryCode)}&areaId=${encodeURIComponent(data.areaId)}`,
          params,
        );
        check(count, { 'search/workers/count 200': (r) => r.status === 200 });
      }

      const bookings = http.get(`${BASE_URL}/api/v1/bookings?page=1&limit=10`, params);
      check(bookings, { 'bookings 200': (r) => r.status === 200 });

      const inbox = http.get(`${BASE_URL}/api/v1/notifications?page=1&limit=10`, params);
      check(inbox, { 'notifications 200': (r) => r.status === 200 });
    });
  }

  sleep(1);
}
