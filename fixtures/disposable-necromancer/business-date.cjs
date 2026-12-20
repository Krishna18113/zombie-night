// Intentionally defective: UTC midnight can still be yesterday in local time.
exports.businessDay = (instant) => new Date(instant).getDate();
