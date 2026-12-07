/** Fixtures shared by the end-to-end scripts: a small kitchen with two libretas. */

import { encodePolyline } from '../../js/lib/route.js';

export const ADMIN = { email: 'admin@test.com', password: 'secret123', name: 'Alan Oficina' };

/** Around Leamington, Ontario: each location a few hundred metres to a few kilometres apart. */
export const WHERE = {
  kitchen: { lat: 42.0530, lng: -82.5990 },
  'fA:a1': { lat: 42.0712, lng: -82.6204 },
  'fA:a2': { lat: 42.0719, lng: -82.6217 },
  'fA:a3': { lat: 42.0884, lng: -82.6031 },
  'fB:b1': { lat: 42.1105, lng: -82.6542 },
  'fC:c1': { lat: 42.0291, lng: -82.5713 },
  'fC:c2': { lat: 42.0302, lng: -82.5694 },
};

export const farm = (name, places, extra = {}) => ({
  name, contactName: '', phone: '519 555 0100', address: '', notes: '', status: 'active',
  locations: places.map(([id, label]) => ({ id, name: label })),
  deliveryDays: [0, 1, 2, 3, 4, 5, 6], deliveryWindow: '11:00 – 13:00', cycleAnchor: '2026-09-09',
  defaultPayEvery: 14, graceDays: 3, defaultMealsPerDay: 1, ...extra,
});

export const person = (name, farmId, farmName, locationId, locationName, mealsPerDay = 1) => ({
  name, farmId, farmName, locationId, locationName, mealsPerDay,
  deliveryDays: [0, 1, 2, 3, 4, 5, 6], status: 'active', cycleAnchor: '2026-09-09', startedOn: '2026-09-09',
  payEvery: 14, graceDays: 3, email: '',
});

export function baseSeed() {
  return {
    [`staff/${ADMIN.email}`]: { email: ADMIN.email, name: ADMIN.name, role: 'panel' },
    'config/bootstrap': { ownerUid: 'x', ownerEmail: ADMIN.email },
    'config/pricing': { tiers: [{ mealsPerDay: 1, price: 75 }, { mealsPerDay: 2, price: 140 }], referenceDays: 12, extraMealPrice: 6.25 },
    'config/packing': {
      autoPrint: false,
      lines: [
        { id: 'l1', name: 'Libreta 1', farmIds: [], placeIds: ['fA:a1', 'fA:a2', 'fA:a3', 'fB:b1'], order: ['fB:b1', 'fA:a1', 'fA:a3', 'fA:a2'] },
        { id: 'l2', name: 'Libreta 2', farmIds: [], placeIds: ['fC:c1', 'fC:c2'], order: [] },
      ],
    },
    'farms/fA': farm('Mucci Farms', [['a1', 'Casa 1'], ['a2', 'Casa 2'], ['a3', 'Bloque Norte']]),
    'farms/fB': farm('Berry Fields', [['b1', 'Campo Sur']]),
    'farms/fC': farm('Del Lago', [['c1', 'Casa Azul'], ['c2', 'Casa Roja']]),
    'clients/c1': person('Ana López', 'fA', 'Mucci Farms', 'a1', 'Casa 1', 2),
    'clients/c2': person('Beto Ruiz', 'fA', 'Mucci Farms', 'a1', 'Casa 1'),
    'clients/c3': person('Carla Díaz', 'fA', 'Mucci Farms', 'a2', 'Casa 2'),
    'clients/c4': person('Dani Soto', 'fA', 'Mucci Farms', 'a3', 'Bloque Norte'),
    'clients/c5': person('Eva Mora', 'fB', 'Berry Fields', 'b1', 'Campo Sur', 2),
    'clients/c6': person('Fito Paz', 'fC', 'Del Lago', 'c1', 'Casa Azul'),
    'packers/p1': { name: 'Juan Reparte', pin: '4821', active: true, lineId: 'l1', can: { pack: true } },
    'packers/p2': { name: 'Lupe Cocina', pin: '7310', active: true, lineId: 'l2', can: { pack: true } },
  };
}

/**
 * The readings of a van driving from one place to another the way roads go
 * out there: along one side of the block, then the other. `[{ lat, lng }]`,
 * the two ends included, a reading every hundred metres or so.
 */
export function driveBetween(from, to, step = 110) {
  const corner = { lat: from.lat, lng: to.lng };
  const out = [];
  const stretch = (a, b) => {
    const metres = Math.hypot((b.lat - a.lat) * 110540, (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));
    const n = Math.max(1, Math.round(metres / step));
    for (let i = out.length ? 1 : 0; i <= n; i += 1) {
      out.push({ lat: a.lat + (b.lat - a.lat) * (i / n), lng: a.lng + (b.lng - a.lng) * (i / n) });
    }
  };
  stretch(from, corner);
  stretch(corner, to);
  return out;
}

/** The same road as short text, the way a learned road is stored. */
export const roadLine = (from, to) => encodePolyline(driveBetween(from, to).map((one) => [one.lat, one.lng]), 5);
