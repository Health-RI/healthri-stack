import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../core/config.service';
import { CommentService } from './comment.service';

describe('CommentService', () => {
  let service: CommentService;
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CommentService);
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  it('reads the conversation of one request', () => {
    service.list('r1').subscribe();
    const request = http.expectOne(`${api}/r1/comments`);
    expect(request.request.method).toBe('GET');
    request.flush([]);
  });

  it('adds a message by posting just its text', () => {
    service.add('r1', 'Hello').subscribe();
    const request = http.expectOne(`${api}/r1/comments`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ text: 'Hello' });
    request.flush({ id: 'c1', author: 'a', text: 'Hello', created_on: null });
  });
});
