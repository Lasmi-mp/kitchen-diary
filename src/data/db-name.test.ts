import { databaseName } from './db'

const at = (href: string) => new URL(href)

describe('databaseName', () => {
  it('is the one diary database everywhere but the developer machine', () => {
    for (const href of [
      'https://example.github.io/kitchen-diary/?device=b',
      'https://localhost.example.com/?device=b',
      'https://localhost@example.com/?device=b',
      'https://example.com:5190/?device=b&emu=anna',
      'http://192.168.0.10:5190/?device=b',
    ]) {
      expect(databaseName(at(href))).toBe('kitchen-diary')
    }
  })

  it('opens a separate database for a named device on localhost only', () => {
    expect(databaseName(at('http://localhost:5190/kitchen-diary/?device=b'))).toBe('kitchen-diary-device-b')
    expect(databaseName(at('http://LOCALHOST:5190/?device=b'))).toBe('kitchen-diary-device-b')
    expect(databaseName(at('http://127.0.0.1:5190/?device=phone_2'))).toBe('kitchen-diary-device-phone_2')
    expect(databaseName(at('http://localhost:5190/'))).toBe('kitchen-diary')
  })

  it('ignores a name that is not a plain short word', () => {
    expect(databaseName(at('http://localhost:5190/?device=../x'))).toBe('kitchen-diary')
    expect(databaseName(at('http://localhost:5190/?device='))).toBe('kitchen-diary')
    expect(databaseName(at(`http://localhost:5190/?device=${'a'.repeat(41)}`))).toBe('kitchen-diary')
  })
})
