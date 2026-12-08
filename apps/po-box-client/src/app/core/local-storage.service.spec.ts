import { TestBed } from '@angular/core/testing';
import { LocalStorageService } from './local-storage.service';

describe('LocalStorageService', () => {
  let storage: LocalStorageService;

  beforeEach(() => {
    localStorage.clear();
    storage = TestBed.inject(LocalStorageService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps a value until it is removed', () => {
    storage.setItem('k', 'v');
    expect(storage.getItem('k')).toBe('v');

    storage.removeItem('k');
    expect(storage.getItem('k')).toBeNull();
  });

  it('does not throw when the browser refuses storage, and reads as empty', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked);

    expect(storage.getItem('k')).toBeNull();
    expect(() => {
      storage.setItem('k', 'v');
      storage.removeItem('k');
    }).not.toThrow();
  });
});
