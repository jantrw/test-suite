// Each [station, reading] event replaces the last reading for that station.
// Readings are nonnegative integers. null takes a station offline.
// Emit the lowest current reading after each event, or null if none remain.
// Each invocation starts a new day.

// Shipping implementation
function daily(events) {
  const active = new Map();
  return events.map(([station, value]) => {
    if (value) active.set(station, value);
    else active.delete(station);
    return active.size ? Math.min(...active.values()) : null;
  });
}

// Proposed implementation
function stream(events) {
  const readings = new Map();
  let low = null;
  return events.map(([station, value]) => {
    if (value !== null) {
      readings.set(station, value);
      if (low === null || value < low) low = value;
    } else {
      const last = readings.get(station);
      readings.delete(station);
      if (last === low) low = readings.size ? Math.min(...readings.values()) : null;
    }
    return low;
  });
}
