import { TestBed } from '@angular/core/testing';
import { PageScroll, type ViewPosition } from './page-scroll';
import { ReplyArrival } from './reply-arrival';

describe('ReplyArrival', () => {
  let arrival: ReplyArrival;
  let moved: boolean;
  let position: ViewPosition;
  let fullyInView: Map<Element, boolean>;
  let scroll: {
    mark: jest.Mock;
    movedSinceMark: jest.Mock<boolean, []>;
    isFullyInView: jest.Mock<boolean, [Element]>;
    whereIs: jest.Mock<ViewPosition, [Element]>;
    reveal: jest.Mock;
  };
  const reply = document.createElement('li');
  const questions = document.createElement('section');

  beforeEach(() => {
    moved = false;
    position = 'below';
    fullyInView = new Map();
    scroll = {
      mark: jest.fn(),
      movedSinceMark: jest.fn(() => moved),
      isFullyInView: jest.fn((element: Element) => fullyInView.get(element) ?? false),
      whereIs: jest.fn(() => position),
      reveal: jest.fn(),
    };
    TestBed.configureTestingModule({ providers: [{ provide: PageScroll, useValue: scroll }] });
    arrival = TestBed.inject(ReplyArrival);
  });

  afterEach(() => {
    arrival.withdraw();
  });

  it('notes where the page is when a message goes out', () => {
    arrival.begin();
    expect(scroll.mark).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the reply and its questions are already in full view', () => {
    fullyInView.set(reply, true).set(questions, true);
    expect(arrival.arrived(reply, questions)).toBe('in-view');
    expect(scroll.reveal).not.toHaveBeenCalled();
  });

  it('does nothing for a reply in full view that asks no questions', () => {
    fullyInView.set(reply, true);
    expect(arrival.arrived(reply)).toBe('in-view');
  });

  it('scrolls to the reply when its questions are out of view, though the reply is not', () => {
    fullyInView.set(reply, true);
    expect(arrival.arrived(reply, questions)).toBe('revealed');
    expect(scroll.reveal).toHaveBeenCalledWith(reply);
  });

  it('scrolls to the reply when the person stayed where they were', () => {
    expect(arrival.arrived(reply)).toBe('revealed');
    expect(scroll.reveal).toHaveBeenCalledWith(reply);
    expect(arrival.offer()).toBeNull();
  });

  it('offers the reply instead when the person scrolled away, and says which way it is', () => {
    moved = true;
    position = 'above';
    expect(arrival.arrived(reply)).toBe('offered');
    expect(scroll.reveal).not.toHaveBeenCalled();
    expect(arrival.offer()).toBe('above');
  });

  it('leaves alone a reply the person can partly see after scrolling', () => {
    moved = true;
    position = 'in-view';
    expect(arrival.arrived(reply)).toBe('in-view');
    expect(arrival.offer()).toBeNull();
  });

  it('goes to the offered reply from the button, with focus, and withdraws the offer', () => {
    moved = true;
    arrival.arrived(reply);
    arrival.showOffered();
    expect(scroll.reveal).toHaveBeenCalledWith(reply, { focus: true });
    expect(arrival.offer()).toBeNull();
  });

  it('withdraws the offer once the person scrolls to the reply themselves', () => {
    moved = true;
    arrival.arrived(reply);
    window.dispatchEvent(new Event('scroll'));
    expect(arrival.offer()).toBe('below');

    position = 'in-view';
    window.dispatchEvent(new Event('scroll'));
    expect(arrival.offer()).toBeNull();
  });

  it('listens to scrolling only while there is an offer', () => {
    const add = jest.spyOn(window, 'addEventListener');
    const remove = jest.spyOn(window, 'removeEventListener');
    arrival.arrived(reply);
    expect(add).not.toHaveBeenCalledWith('scroll', expect.anything(), expect.anything());

    moved = true;
    arrival.arrived(reply);
    expect(add).toHaveBeenCalledWith('scroll', expect.any(Function), { passive: true });
    arrival.withdraw();
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function));
    add.mockRestore();
    remove.mockRestore();
  });

  it('withdraws an earlier offer when the next message goes out or the conversation changes', () => {
    moved = true;
    arrival.arrived(reply);
    arrival.begin();
    expect(arrival.offer()).toBeNull();
  });
});
