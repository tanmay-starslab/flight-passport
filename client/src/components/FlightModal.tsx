import { useEffect, useMemo, useState } from 'react';
import { X } from '@phosphor-icons/react';
import {
  estimateFlightDurationMinutes,
  formatDuration,
  getAirport,
  haversineDistanceKm,
  kmToMiles,
  searchAirports,
} from '@shared/airports';
import type { Airport, FlightRecord } from '@shared/types';

interface FlightModalProps {
  open: boolean;
  flight: FlightRecord | null;
  defaultPassengerName?: string;
  onClose: () => void;
  onSave: (payload: Partial<FlightRecord>, existingId?: string) => Promise<void>;
}

function AirportPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (iata: string) => void;
}) {
  const [query, setQuery] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  const matches: Airport[] = useMemo(() => {
    if (!focused) return [];
    const q = query.trim();
    if (!q) return searchAirports('DEL', 5);
    return searchAirports(q, 6);
  }, [query, focused]);

  return (
    <div className="relative">
      <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
        {label}
      </label>
      <input
        type="text"
        value={query}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 160)}
        onChange={(e) => {
          const val = e.target.value.toUpperCase();
          setQuery(val);
          if (val.length === 3 && getAirport(val)) onChange(val);
        }}
        placeholder="DEL, BLR, DXB..."
        className="editorial-input font-mono-data uppercase"
      />
      {focused && matches.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-52 overflow-y-auto rounded-md border border-[var(--border-strong)] bg-[var(--surface)] shadow-sm">
          {matches.map((ap) => (
            <li key={ap.iata}>
              <button
                type="button"
                onMouseDown={() => {
                  onChange(ap.iata);
                  setQuery(ap.iata);
                  setFocused(false);
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-2)]"
              >
                <span>
                  <span className="font-mono-data font-semibold text-[var(--accent)]">
                    {ap.iata}
                  </span>{' '}
                  <span className="text-[var(--ink)]">{ap.city}</span>
                </span>
                <span className="text-[12px] text-[var(--ink-muted)]">{ap.countryCode}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FlightModal({
  open,
  flight,
  defaultPassengerName,
  onClose,
  onSave,
}: FlightModalProps) {
  const [date, setDate] = useState('');
  const [origin, setOrigin] = useState('DEL');
  const [destination, setDestination] = useState('BLR');
  const [departureTime, setDepartureTime] = useState('');
  const [arrivalTime, setArrivalTime] = useState('');
  const [airlineCode, setAirlineCode] = useState('');
  const [flightNumber, setFlightNumber] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('');
  const [aircraft, setAircraft] = useState('');
  const [seat, setSeat] = useState('');
  const [cabin, setCabin] = useState('Economy');
  const [pnr, setPnr] = useState('');
  const [passengerName, setPassengerName] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (flight) {
      setDate(flight.date);
      setOrigin(flight.origin);
      setDestination(flight.destination);
      setDepartureTime(flight.departureTime || '');
      setArrivalTime(flight.arrivalTime || '');
      setAirlineCode(flight.airlineCode || '');
      setFlightNumber(flight.flightNumber || '');
      setDurationMinutes(flight.durationMinutes ? String(flight.durationMinutes) : '');
      setAircraft(flight.aircraft || '');
      setSeat(flight.seat || '');
      setCabin(flight.cabin || 'Economy');
      setPnr(flight.pnr || '');
      setPassengerName(flight.passengerName || '');
      setNotes(flight.notes || '');
    } else {
      setDate(new Date().toISOString().slice(0, 10));
      setOrigin('DEL');
      setDestination('BLR');
      setDepartureTime('');
      setArrivalTime('');
      setAirlineCode('');
      setFlightNumber('');
      setDurationMinutes('');
      setAircraft('');
      setSeat('');
      setCabin('Economy');
      setPnr('');
      setPassengerName(defaultPassengerName || '');
      setNotes('');
    }
  }, [open, flight, defaultPassengerName]);

  const preview = useMemo(() => {
    const a = getAirport(origin);
    const b = getAirport(destination);
    if (!a || !b || a.iata === b.iata) return null;
    const km = haversineDistanceKm(a.lat, a.lon, b.lat, b.lon);
    return {
      km,
      miles: kmToMiles(km),
      estMinutes: estimateFlightDurationMinutes(km),
      a,
      b,
    };
  }, [origin, destination]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!date || !origin || !destination) {
      setError('Date, origin, and destination are required.');
      return;
    }
    if (origin === destination) {
      setError('Origin and destination must be different airports.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const dur = Number.parseInt(durationMinutes, 10);
      await onSave(
        {
          date,
          origin: origin.toUpperCase(),
          destination: destination.toUpperCase(),
          departureTime: departureTime || undefined,
          arrivalTime: arrivalTime || undefined,
          airlineCode: airlineCode.trim().toUpperCase() || undefined,
          flightNumber: flightNumber.trim() || undefined,
          durationMinutes: Number.isFinite(dur) && dur > 0 ? dur : undefined,
          aircraft: aircraft.trim() || undefined,
          seat: seat.trim() || undefined,
          cabin: cabin.trim() || undefined,
          pnr: pnr.trim().toUpperCase() || undefined,
          passengerName: passengerName.trim() || undefined,
          notes: notes.trim() || undefined,
        },
        flight?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save flight.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="editorial-card max-h-[90vh] w-full max-w-2xl overflow-y-auto">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
          <h2 className="font-display text-[1.75rem] leading-none text-[var(--ink)]">
            {flight ? 'Edit Flight' : 'Add Flight Manually'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            aria-label="Close modal"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {error && (
            <div className="rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-[14px] text-[var(--accent)]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Date
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="editorial-input font-mono-data"
              />
            </div>
            <AirportPicker label="From (Origin)" value={origin} onChange={setOrigin} />
            <AirportPicker label="To (Destination)" value={destination} onChange={setDestination} />
          </div>

          {preview && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-[13px] text-[var(--ink-secondary)]">
              <span>
                <strong className="font-medium text-[var(--ink)]">{preview.a.city}</strong> →{' '}
                <strong className="font-medium text-[var(--ink)]">{preview.b.city}</strong>
              </span>
              <span className="font-mono-data text-[var(--ink)]">
                {preview.km.toLocaleString()} km · {preview.miles.toLocaleString()} mi · est.{' '}
                {formatDuration(preview.estMinutes)}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Departure
              </label>
              <input
                type="time"
                value={departureTime}
                onChange={(e) => setDepartureTime(e.target.value)}
                className="editorial-input font-mono-data"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Arrival
              </label>
              <input
                type="time"
                value={arrivalTime}
                onChange={(e) => setArrivalTime(e.target.value)}
                className="editorial-input font-mono-data"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Airline Code
              </label>
              <input
                type="text"
                maxLength={3}
                placeholder="6E"
                value={airlineCode}
                onChange={(e) => setAirlineCode(e.target.value.toUpperCase())}
                className="editorial-input font-mono-data uppercase"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Flight Number
              </label>
              <input
                type="text"
                placeholder="6E 2134"
                value={flightNumber}
                onChange={(e) => setFlightNumber(e.target.value)}
                className="editorial-input font-mono-data"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Duration (min)
              </label>
              <input
                type="number"
                min={0}
                placeholder="Auto"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="editorial-input font-mono-data"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Aircraft
              </label>
              <input
                type="text"
                placeholder="A320neo"
                value={aircraft}
                onChange={(e) => setAircraft(e.target.value)}
                className="editorial-input"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Seat
              </label>
              <input
                type="text"
                placeholder="12A"
                value={seat}
                onChange={(e) => setSeat(e.target.value)}
                className="editorial-input font-mono-data"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Cabin
              </label>
              <select
                value={cabin}
                onChange={(e) => setCabin(e.target.value)}
                className="editorial-input"
              >
                <option value="Economy">Economy</option>
                <option value="Premium Economy">Premium Economy</option>
                <option value="Business">Business</option>
                <option value="First">First</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Booking Reference (PNR)
              </label>
              <input
                type="text"
                placeholder="AB12CD"
                value={pnr}
                onChange={(e) => setPnr(e.target.value.toUpperCase())}
                className="editorial-input font-mono-data uppercase"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Passenger Name
              </label>
              <input
                type="text"
                placeholder="Tanmay Singh"
                value={passengerName}
                onChange={(e) => setPassengerName(e.target.value)}
                className="editorial-input"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
              Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes about this flight"
              className="editorial-input"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border)] pt-4">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-accent">
              {saving ? 'Saving...' : flight ? 'Save Changes' : 'Add Flight'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
