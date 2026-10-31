import { TestBed } from '@angular/core/testing';
import { VideoEmbedService } from './video-embed.service';

describe('VideoEmbedService', () => {
  const embeds = TestBed.inject(VideoEmbedService);

  it('embeds a Vimeo page with tracking off', () => {
    expect(embeds.embedUrl('https://vimeo.com/992082102')).toBe(
      'https://player.vimeo.com/video/992082102?dnt=1',
    );
  });

  it('embeds YouTube pages through the no-cookie host', () => {
    expect(embeds.embedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
    expect(embeds.embedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
  });

  it.each([
    'https://evil.example/vimeo.com/123',
    'https://vimeo.com.evil.example/123',
    'javascript:alert(1)',
    'not a url',
    'https://vimeo.com/channels/staffpicks',
    'https://www.youtube.com/watch?v=../x',
  ])('refuses %s', (url) => {
    expect(embeds.embedUrl(url)).toBeNull();
    expect(embeds.trustedEmbedUrl(url)).toBeNull();
  });
});
