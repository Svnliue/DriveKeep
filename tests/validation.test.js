const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePositiveInt,
  parseCoordinates,
  normalizeEmail,
  normalizePhone,
  normalizeName,
  validateDriveMode,
  calculateDurationMinutes,
  formatPriceTL,
} = require('../src/utils/validation');

describe('validation utilities', () => {
  it('parsePositiveInt accepts positive integers and rejects invalid values', () => {
    assert.equal(parsePositiveInt(1), 1);
    assert.equal(parsePositiveInt('42'), 42);
    assert.equal(parsePositiveInt(' 7 '), 7);
    assert.equal(parsePositiveInt(0), null);
    assert.equal(parsePositiveInt(-3), null);
    assert.equal(parsePositiveInt(1.5), null);
    assert.equal(parsePositiveInt('12abc'), null);
    assert.equal(parsePositiveInt(null), null);
  });

  it('parseCoordinates validates latitude and longitude bounds', () => {
    assert.deepEqual(parseCoordinates('40.65', '35.84'), { lat: 40.65, lon: 35.84 });
    assert.deepEqual(parseCoordinates(-90, 180), { lat: -90, lon: 180 });
    assert.equal(parseCoordinates(91, 35), null);
    assert.equal(parseCoordinates(40, -181), null);
    assert.equal(parseCoordinates('abc', '35.84'), null);
    assert.equal(parseCoordinates('', '35.84'), null);
    assert.equal(parseCoordinates(undefined, 35.84), null);
  });

  it('normalizeEmail trims, lowercases, and validates email addresses', () => {
    assert.equal(normalizeEmail('  User@Example.COM '), 'user@example.com');
    assert.equal(normalizeEmail('not-an-email'), null);
    assert.equal(normalizeEmail('a@b@c.com'), null);
    assert.equal(normalizeEmail(''), null);
  });

  it('normalizePhone normalizes Turkish phone formats to 11 digits starting with 0', () => {
    assert.equal(normalizePhone('(0555) 123-45-67'), '05551234567');
    assert.equal(normalizePhone('+90 555 123 45 67'), '05551234567');
    assert.equal(normalizePhone('5551234567'), '05551234567');
    assert.equal(normalizePhone('12345'), null);
    assert.equal(normalizePhone('15551234567'), null);
  });

  it('normalizeName cleans spacing and title-cases Turkish names', () => {
    assert.equal(normalizeName('  ayşe   yılmaz '), 'Ayşe Yılmaz');
    assert.equal(normalizeName('iSMAİL ışık'), 'İsmail Işık');
    assert.equal(normalizeName('A'), null);
    assert.equal(normalizeName('   '), null);
  });

  it('validateDriveMode defaults to Standart and rejects unknown values', () => {
    assert.equal(validateDriveMode(undefined), 'Standart');
    assert.equal(validateDriveMode(''), 'Standart');
    assert.equal(validateDriveMode('Eko'), 'Eko');
    assert.equal(validateDriveMode('Spor'), 'Spor');
    assert.equal(validateDriveMode('Turbo'), null);
  });

  it('calculateDurationMinutes and formatPriceTL format values safely', () => {
    assert.equal(calculateDurationMinutes(0), 1);
    assert.equal(calculateDurationMinutes(-10), 1);
    assert.equal(calculateDurationMinutes(61), 2);
    assert.equal(calculateDurationMinutes(600), 10);
    assert.equal(formatPriceTL(140), '140.00 TL');
    assert.equal(formatPriceTL('35.5'), '35.50 TL');
    assert.equal(formatPriceTL(-5), '0.00 TL');
  });
});
