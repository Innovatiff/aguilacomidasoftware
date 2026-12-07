/** Fixtures shared by the end-to-end scripts: a small kitchen with two libretas. */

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

/** A routing service that answers like the real one, from straight lines made a little longer. */
export function fakeRoads(coords) {
  const R = 6371008.8; const rad = (d) => (d * Math.PI) / 180;
  const far = (a, b) => {
    const dLat = rad(b.lat - a.lat); const dLng = rad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s)) * 1.4;
  };
  const distances = coords.map((a) => coords.map((b) => Math.round(far(a, b))));
  return { code: 'Ok', distances, durations: distances.map((row) => row.map((m) => Math.round(m / 13))) };
}
