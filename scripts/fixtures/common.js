// Shared helpers for synthetic data: a seeded random generator (same seed = same data,
// so anyone can recreate it) and fake names. No real student data is ever used.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Aisha', 'Ben', 'Chloe', 'Daniel', 'Elena', 'Farid', 'Grace', 'Hassan', 'Isla', 'Jamal', 'Kenji', 'Layla', 'Marco', 'Nadia', 'Omar', 'Priya', 'Quinn', 'Rania', 'Samir', 'Tara', 'Usman', 'Vera', 'Wei', 'Ximena', 'Yara', 'Zain', 'Amir', 'Bianca', 'Caleb', 'Dina', 'Ethan', 'Fatima', 'Gabriel', 'Hana', 'Ivan', 'Jade', 'Karim', 'Lucia', 'Mina', 'Noah'];
const LAST = ['Ahmed', 'Brown', 'Chen', 'Dubois', 'Evans', 'Fernandes', 'Garcia', 'Haddad', 'Ito', 'Jones', 'Khan', 'Lee', 'Martin', 'Nguyen', 'Osei', 'Patel', 'Qureshi', 'Rossi', 'Singh', 'Tremblay', 'Usman', 'Valdez', 'Wong', 'Xu', 'Yilmaz', 'Zhang'];

function fakePerson(i, rand) {
  const first = FIRST[Math.floor(rand() * FIRST.length)];
  const last = LAST[Math.floor(rand() * LAST.length)];
  return {
    name: `${first} ${last}`,
    email: `${first}.${last}.${i}@campusplay.test`.toLowerCase(),
    studentId: String(900000000 + i),
  };
}

const FACILITIES = [
  { name: 'Main Gym – Court 1', location: 'Athletics Centre, level 1', sports: 'basketball,volleyball', capacity: 20 },
  { name: 'Main Gym – Court 2', location: 'Athletics Centre, level 1', sports: 'basketball,volleyball', capacity: 20 },
  { name: 'Upper Field', location: 'North campus fields', sports: 'soccer', capacity: 22 },
  { name: 'Indoor Fieldhouse', location: 'Fieldhouse, east entrance', sports: 'soccer,volleyball', capacity: 22 },
];

module.exports = { mulberry32, fakePerson, FACILITIES };
