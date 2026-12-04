import { render, screen, fireEvent, act } from '@testing-library/react';
import { UpdatePrompt } from './UpdatePrompt';
import { setLang } from '../i18n';

const sw = vi.hoisted(() => ({ needRefresh: false, setNeedRefresh: vi.fn(), updateServiceWorker: vi.fn() }));
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [sw.needRefresh, sw.setNeedRefresh],
    offlineReady: [false, vi.fn()],
    updateServiceWorker: sw.updateServiceWorker,
  }),
}));

beforeEach(() => {
  localStorage.clear();
  act(() => setLang('en'));
  sw.needRefresh = false;
  sw.setNeedRefresh.mockClear();
  sw.updateServiceWorker.mockClear();
});

test('прихований, поки нової версії немає', () => {
  const { container } = render(<UpdatePrompt />);
  expect(container).toBeEmptyDOMElement();
});

test('зʼявляється з обома кнопками, коли чекає нова версія', () => {
  sw.needRefresh = true;
  render(<UpdatePrompt />);
  expect(screen.getByRole('status')).toHaveTextContent(/new version/i);
  expect(screen.getByRole('button', { name: 'Update' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Later' })).toBeInTheDocument();
});

test('«пізніше» ховає смужку', () => {
  sw.needRefresh = true;
  render(<UpdatePrompt />);
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  expect(sw.setNeedRefresh).toHaveBeenCalledWith(false);
});

test('«оновити» викликає оновлення з перезавантаженням', () => {
  sw.needRefresh = true;
  render(<UpdatePrompt />);
  fireEvent.click(screen.getByRole('button', { name: 'Update' }));
  expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
});

test('тексти міняються разом із мовою', () => {
  sw.needRefresh = true;
  render(<UpdatePrompt />);
  act(() => setLang('uk'));
  expect(screen.getByRole('button', { name: 'Оновити' })).toBeInTheDocument();
});
