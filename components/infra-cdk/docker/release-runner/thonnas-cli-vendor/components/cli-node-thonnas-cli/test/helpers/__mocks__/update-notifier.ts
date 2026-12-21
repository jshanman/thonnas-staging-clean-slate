/**
 * Mock for update-notifier (ES module)
 */

const updateNotifier = jest.fn(() => ({
  update: null,
}));

export default updateNotifier;


