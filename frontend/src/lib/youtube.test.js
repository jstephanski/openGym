import { describe, it, expect } from 'vitest'
import { youtubeId, youtubeStart, youtubeLinks } from './youtube.js'

describe('YouTube exercise links', () => {
  it('accepts only known hosts and complete video IDs', () => {
    for (const url of ['https://youtu.be/99QhMQoxmOk', 'youtube.com/watch?v=99QhMQoxmOk', 'https://m.youtube.com/shorts/99QhMQoxmOk', 'https://www.youtube-nocookie.com/embed/99QhMQoxmOk']) {
      expect(youtubeId(url)).toBe('99QhMQoxmOk')
    }
    for (const url of ['https://youtube.com.evil.test/watch?v=99QhMQoxmOk', 'javascript:alert(1)', 'https://user@youtube.com/watch?v=99QhMQoxmOk', 'https://youtube.com:8443/watch?v=99QhMQoxmOk', 'https://youtube.com/playlist?list=99QhMQoxmOk', 'https://youtu.be/x', null]) expect(youtubeId(url)).toBeNull()
  })
  it('extracts start timestamps in seconds from YouTube URLs', () => {
    expect(youtubeStart('https://www.youtube.com/watch?v=2dggrPdKVeU&t=176s')).toBe(176)
    expect(youtubeStart('https://youtu.be/2dggrPdKVeU?t=176')).toBe(176)
    expect(youtubeStart('https://www.youtube.com/watch?v=2dggrPdKVeU&start=95')).toBe(95)
    expect(youtubeStart('https://www.youtube.com/watch?v=2dggrPdKVeU&t=2m56s')).toBe(176)
    expect(youtubeStart('https://www.youtube.com/watch?v=2dggrPdKVeU&t=1h2m3s')).toBe(3723)
    expect(youtubeStart('https://www.youtube.com/watch?v=2dggrPdKVeU#t=45s')).toBe(45)
    expect(youtubeStart('https://www.youtube.com/watch?v=2dggrPdKVeU')).toBe(0)
    expect(youtubeStart('https://youtube.com.evil.test/watch?v=2dggrPdKVeU&t=176s')).toBe(0)
  })
  it('extracts and deduplicates video references without treating other links as embeds', () => {
    expect(youtubeLinks('Squat: https://www.youtube.com/watch?v=99QhMQoxmOk; same: https://youtu.be/99QhMQoxmOk\nOther: https://example.org')).toEqual(['https://youtu.be/99QhMQoxmOk'])
  })
})
