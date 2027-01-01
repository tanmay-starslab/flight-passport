import test from 'node:test';
import assert from 'node:assert/strict';
import { computePassportStats } from '../../shared/stats';
import {
  buildPlaybackSchedule,
  computeLegPacingWeight,
  locateTimeInSchedule,
} from '../../shared/pacing';
import { enrichFlight } from '../../shared/airports';
import { parseFlightDocument } from '../src/parser/flightParser';
import { deduplicateAndApplyCancellations } from '../src/parser/dedup';
import { parseIcsContent, importUploadedFiles } from '../src/parser/fileImport';
import {
  crossVerifyWithTimeline,
  parseMapsTimeline,
} from '../src/parser/mapsTimeline';
import { detectImapServer } from '../src/services/imapSync';
import { normalizeIcalUrl } from '../src/services/icalSync';

const DEFAULT_OPTS = {
  passengerNames: ['Tanmay Singh'],
  filterByPassenger: true,
  startDate: '2022-05-01',
};

test('1. IndiGo May 2022 DEL -> BLR e-ticket text parsing for Tanmay Singh', () => {
  const emailText = `
    IndiGo E-Ticket Confirmation
    Booking Reference (PNR): XK7M9P
    Passenger Name: Tanmay Singh
    Flight: 6E 2134
    Date: 14 May 2022
    New Delhi (DEL) → Bengaluru (BLR)
    Departure: 06:15  Arrival: 09:00
    Seat: 14A  Aircraft: A320neo
  `;

  const result = parseFlightDocument(
    {
      text: emailText,
      subject: 'Your IndiGo Itinerary - XK7M9P',
      source: { type: 'gmail', accountEmail: 'tanmay@example.com', messageId: 'm1' },
    },
    DEFAULT_OPTS
  );

  assert.equal(result.skippedOtherPassenger, false);
  assert.equal(result.flights.length, 1);
  const f = result.flights[0];
  assert.equal(f.origin, 'DEL');
  assert.equal(f.destination, 'BLR');
  assert.equal(f.date, '2022-05-14');
  assert.equal(f.flightNumber, '6E 2134');
  assert.equal(f.airlineCode, '6E');
  assert.equal(f.pnr, 'XK7M9P');
  assert.equal(f.departureTime, '06:15');
  assert.equal(f.arrivalTime, '09:00');
  assert.equal(f.durationMinutes, 165);
  assert.equal(f.seat, '14A');
  assert.ok(f.distanceKm > 1600 && f.distanceKm < 1900);
});

test('2. MakeMyTrip round-trip (DEL -> BOM and BOM -> DEL) multi-leg extraction', () => {
  const mmtText = `
    MakeMyTrip Flight Booking Confirmed
    Booking ID: MMT829104
    Airline PNR: V7Q9RT
    Traveller: Mr. Tanmay Singh

    Onward Flight - 10 Aug 2023
    Vistara UK 995
    DEL - BOM
    09:30 - 11:45

    Return Flight - 14 Aug 2023
    Vistara UK 986
    BOM - DEL
    19:15 - 21:30
  `;

  const result = parseFlightDocument(
    {
      text: mmtText,
      subject: 'MakeMyTrip E-Ticket DEL-BOM-DEL',
      source: { type: 'gmail', accountEmail: 'tanmay@example.com', messageId: 'm2' },
    },
    DEFAULT_OPTS
  );

  assert.equal(result.flights.length, 2);
  assert.equal(result.flights[0].origin, 'DEL');
  assert.equal(result.flights[0].destination, 'BOM');
  assert.equal(result.flights[0].date, '2023-08-10');
  assert.equal(result.flights[0].flightNumber, 'UK 995');

  assert.equal(result.flights[1].origin, 'BOM');
  assert.equal(result.flights[1].destination, 'DEL');
  assert.equal(result.flights[1].date, '2023-08-14');
  assert.equal(result.flights[1].flightNumber, 'UK 986');
});

test('3. Schema.org FlightReservation JSON-LD extraction including cancelled reservation', () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">
          [
            {
              "@context": "http://schema.org",
              "@type": "FlightReservation",
              "reservationNumber": "EK9921",
              "reservationStatus": "http://schema.org/ReservationConfirmed",
              "underName": { "@type": "Person", "name": "Tanmay Singh" },
              "reservationFor": {
                "@type": "Flight",
                "flightNumber": "511",
                "airline": { "@type": "Airline", "iataCode": "EK", "name": "Emirates" },
                "departureAirport": { "@type": "Airport", "iataCode": "DEL" },
                "arrivalAirport": { "@type": "Airport", "iataCode": "DXB" },
                "departureTime": "2024-02-10T04:15:00+05:30",
                "arrivalTime": "2024-02-10T06:35:00+04:00"
              }
            },
            {
              "@context": "http://schema.org",
              "@type": "FlightReservation",
              "reservationNumber": "CNCL88",
              "reservationStatus": "http://schema.org/ReservationCancelled",
              "underName": { "@type": "Person", "name": "Tanmay Singh" },
              "reservationFor": {
                "@type": "Flight",
                "flightNumber": "505",
                "airline": { "@type": "Airline", "iataCode": "AI" },
                "departureAirport": { "@type": "Airport", "iataCode": "DEL" },
                "arrivalAirport": { "@type": "Airport", "iataCode": "GOI" },
                "departureTime": "2024-03-01T10:00:00+05:30"
              }
            }
          ]
        </script>
      </head>
      <body>Flight reservation details</body>
    </html>
  `;

  const result = parseFlightDocument(
    {
      html,
      subject: 'Emirates Booking EK9921',
      source: { type: 'gmail', messageId: 'm3' },
    },
    DEFAULT_OPTS
  );

  assert.equal(result.flights.length, 1);
  assert.equal(result.flights[0].origin, 'DEL');
  assert.equal(result.flights[0].destination, 'DXB');
  assert.equal(result.flights[0].airlineCode, 'EK');
  assert.equal(result.flights[0].flightNumber, 'EK 511');
  assert.equal(result.flights[0].pnr, 'EK9921');
  assert.deepEqual(result.cancelledPnrs, ['CNCL88']);
  assert.equal(result.cancelledRoutes.length, 1);
  assert.equal(result.cancelledRoutes[0].destination, 'GOI');
});

test('4. Passenger filter keeps Tanmay Singh / SINGH/TANMAY and skips Rahul Verma', () => {
  const gdsTicket = `
    Boarding Pass
    Passenger: SINGH/TANMAY MR
    PNR: PQR123
    12 Nov 2023
    AI 805  DEL -> BOM
    08:00 - 10:15
  `;
  const otherTicket = `
    E-Ticket
    Passenger Name: Rahul Verma
    PNR: OTH999
    12 Nov 2023
    AI 805  DEL -> BOM
    08:00 - 10:15
  `;

  const kept = parseFlightDocument(
    { text: gdsTicket, source: { type: 'pdf', filename: 'bp.pdf' } },
    DEFAULT_OPTS
  );
  assert.equal(kept.skippedOtherPassenger, false);
  assert.equal(kept.flights.length, 1);

  const skipped = parseFlightDocument(
    { text: otherTicket, source: { type: 'gmail', messageId: 'm4' } },
    DEFAULT_OPTS
  );
  assert.equal(skipped.skippedOtherPassenger, true);
  assert.equal(skipped.flights.length, 0);
});

test('5. Cancellation email removes a matching booked PNR during deduplication', () => {
  const booked = parseFlightDocument(
    {
      text: `
        IndiGo Confirmation
        PNR: Z9X8C7
        Passenger Name: Tanmay Singh
        20 Sep 2023
        6E 501  DEL -> HYD
        14:00 - 16:15
      `,
      source: { type: 'gmail', messageId: 'm5a' },
    },
    DEFAULT_OPTS
  );

  const cancelEmail = parseFlightDocument(
    {
      text: `
        Your booking has been cancelled.
        Cancellation Confirmation for PNR: Z9X8C7
        Refund initiated to original payment method.
        Route: DEL -> HYD on 20 Sep 2023
      `,
      subject: 'Cancellation Confirmation - Z9X8C7',
      source: { type: 'gmail', messageId: 'm5b' },
    },
    DEFAULT_OPTS
  );

  assert.equal(cancelEmail.flights.length, 0);
  assert.ok(cancelEmail.cancelledPnrs.includes('Z9X8C7'));

  const deduped = deduplicateAndApplyCancellations(
    booked.flights,
    cancelEmail.flights,
    cancelEmail.cancelledPnrs,
    cancelEmail.cancelledRoutes
  );

  assert.equal(deduped.flights.length, 0);
  assert.equal(deduped.cancelledCount, 1);
});

test('6. Deduplication merges Gmail + Google Calendar records into one high-confidence flight', () => {
  const gmailRes = parseFlightDocument(
    {
      text: `
        Air India E-Ticket
        Passenger Name: Tanmay Singh
        PNR: AI772K
        05 Jan 2024
        AI 101  DEL -> JFK
        01:45 - 07:35
        Aircraft: B777  Seat: 21A
      `,
      source: { type: 'gmail', accountEmail: 'tanmay@gmail.com', messageId: 'g1' },
    },
    DEFAULT_OPTS
  );

  const calRes = parseFlightDocument(
    {
      text: 'Flight to New York (DEL -> JFK)',
      emailDate: '2024-01-05',
      source: { type: 'calendar', accountEmail: 'tanmay@gmail.com', messageId: 'c1' },
    },
    DEFAULT_OPTS
  );

  const deduped = deduplicateAndApplyCancellations(
    gmailRes.flights,
    calRes.flights,
    [],
    []
  );

  assert.equal(deduped.flights.length, 1);
  assert.equal(deduped.mergedCount, 1);
  const merged = deduped.flights[0];
  assert.equal(merged.confidence, 'high');
  assert.equal(merged.flightNumber, 'AI 101');
  assert.equal(merged.pnr, 'AI772K');
  assert.equal(merged.sources.length, 2);
  assert.deepEqual(
    merged.sources.map((s) => s.type).sort(),
    ['calendar', 'gmail']
  );
});

test('7. computePassportStats calculates distance, duration, trips, and cumulative timeline', () => {
  const f1 = enrichFlight({
    id: 't1',
    date: '2023-05-01',
    origin: 'DEL',
    destination: 'DXB',
    airlineCode: 'EK',
    flightNumber: 'EK 511',
    durationMinutes: 230,
    durationEstimated: false,
    status: 'confirmed',
    confidence: 'high',
    sources: [{ type: 'manual' }],
  });
  const f2 = enrichFlight({
    id: 't2',
    date: '2023-05-05',
    origin: 'DXB',
    destination: 'DEL',
    airlineCode: 'EK',
    flightNumber: 'EK 512',
    durationMinutes: 210,
    durationEstimated: false,
    status: 'confirmed',
    confidence: 'high',
    sources: [{ type: 'manual' }],
  });
  const f3 = enrichFlight({
    id: 't3',
    date: '2023-09-10',
    origin: 'DEL',
    destination: 'BLR',
    airlineCode: '6E',
    flightNumber: '6E 2134',
    durationMinutes: 165,
    durationEstimated: false,
    status: 'confirmed',
    confidence: 'high',
    sources: [{ type: 'manual' }],
  });

  const stats = computePassportStats([f1, f2, f3]);
  assert.equal(stats.totalFlights, 3);
  assert.equal(stats.totalTrips, 2);
  assert.equal(stats.totalDurationMinutes, 605);
  assert.equal(stats.uniqueAirports, 3);
  assert.equal(stats.uniqueCountries, 2);
  assert.equal(stats.internationalFlights, 2);
  assert.equal(stats.domesticFlights, 1);
  assert.ok(stats.totalKm > 5500);
  assert.ok(stats.totalMiles > 3400);
  assert.equal(stats.timeline.length, 3);
  assert.equal(stats.timeline[2].cumulativeFlights, 3);
  assert.equal(stats.timeline[2].cumulativeKm, stats.totalKm);
});

test('8. .ics calendar import helper parses VEVENT flight entry accurately', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'SUMMARY:Flight DEL -> SIN (SQ 401)',
    'DTSTART:20240615T215000Z',
    'DTEND:20240616T034000Z',
    'LOCATION:Indira Gandhi International Airport (DEL)',
    'DESCRIPTION:Passenger: Tanmay Singh\\nPNR: SQ8842',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const res = parseIcsContent(
    ics,
    { type: 'ics', filename: 'trip.ics' },
    DEFAULT_OPTS
  );

  assert.equal(res.flights.length, 1);
  const f = res.flights[0];
  assert.equal(f.origin, 'DEL');
  assert.equal(f.destination, 'SIN');
  assert.equal(f.date, '2024-06-15');
  assert.equal(f.departureTime, '21:50');
  assert.equal(f.arrivalTime, '03:40');
  assert.equal(f.durationMinutes, 350);
  assert.equal(f.flightNumber, 'SQ 401');
  assert.equal(f.pnr, 'SQ8842');
});

test('9. Google Maps Timeline (modern semanticSegments) verifies booked, flags unflown, and discovers missing flights', () => {
  const bookedFlown = enrichFlight({
    id: 'bk1',
    date: '2024-03-22',
    origin: 'DEL',
    destination: 'SXR',
    flightNumber: '6E 2124',
    status: 'confirmed',
    confidence: 'high',
    sources: [{ type: 'gmail' }],
  });

  const bookedUnflown = enrichFlight({
    id: 'bk2',
    date: '2024-04-10',
    origin: 'DEL',
    destination: 'GOI',
    flightNumber: 'AI 885',
    status: 'confirmed',
    confidence: 'high',
    sources: [{ type: 'gmail' }],
  });

  const timelineJson = {
    semanticSegments: [
      {
        startTime: '2024-03-22T06:00:00+05:30',
        endTime: '2024-03-22T07:35:00+05:30',
        activity: {
          topCandidate: { type: 'FLYING' },
          start: { latLng: '28.5562°, 77.1000°' }, // DEL
          end: { latLng: '33.9871°, 74.7743°' }, // SXR
          distanceMeters: 645000,
        },
      },
      {
        startTime: '2024-05-02T14:00:00+05:30',
        endTime: '2024-05-02T16:15:00+05:30',
        activity: {
          topCandidate: { type: 'FLYING' },
          start: { latLng: '28.5562°, 77.1000°' }, // DEL
          end: { latLng: '19.0896°, 72.8656°' }, // BOM
          distanceMeters: 1138000,
        },
      },
    ],
  };

  const parsed = parseMapsTimeline(timelineJson, 'Timeline.json', '2022-05-01');
  assert.equal(parsed.flights.length, 2);

  const { updatedFlights, summary } = crossVerifyWithTimeline(
    [bookedFlown, bookedUnflown],
    [parsed],
    'Timeline.json'
  );

  assert.deepEqual(summary.verifiedFlightIds, ['bk1']);
  assert.deepEqual(summary.unflownWarningIds, ['bk2']);
  assert.equal(summary.discoveredFlights.length, 1);
  assert.equal(summary.discoveredFlights[0].origin, 'DEL');
  assert.equal(summary.discoveredFlights[0].destination, 'BOM');
  assert.equal(
    updatedFlights.find((f) => f.id === 'bk1')?.locationVerification,
    'verified'
  );
  assert.equal(
    updatedFlights.find((f) => f.id === 'bk2')?.locationVerification,
    'unflown_warning'
  );
});

test('10. Legacy Google Takeout timelineObjects (E7 coords) detects flights', () => {
  const legacy = {
    timelineObjects: [
      {
        activitySegment: {
          activityType: 'FLYING',
          duration: {
            startTimestamp: '2022-05-14T00:45:00Z',
            endTimestamp: '2022-05-14T03:30:00Z',
          },
          startLocation: { latitudeE7: 285562000, longitudeE7: 771000000 }, // DEL
          endLocation: { latitudeE7: 131986000, longitudeE7: 777066000 }, // BLR
          distance: 1705000,
        },
      },
    ],
  };
  const parsed = parseMapsTimeline(legacy, '2022_MAY.json', '2022-05-01');
  assert.equal(parsed.flights.length, 1);
  assert.equal(parsed.flights[0].origin, 'DEL');
  assert.equal(parsed.flights[0].destination, 'BLR');
  assert.equal(parsed.flights[0].date, '2022-05-14');
  assert.equal(parsed.flights[0].durationMinutes, 165);
});

test('11. AirTrail / Flighty / MyFlightRadar24 style CSV import parses aliased columns', async () => {
  const csv = [
    'Date,From,To,Flight,Airline,Duration,Seat,Cabin',
    '2023-08-14,"Indira Gandhi Intl (DEL)","Singapore Changi (SIN)",SQ 401,"Singapore Airlines (SQ)",05:45,42A,Economy',
    '2023-08-20,SIN,BLR,6E 1006,6E,4h 30m,11C,Economy',
  ].join('\n');

  const res = await importUploadedFiles(
    [
      {
        originalname: 'airtrail-export.csv',
        buffer: Buffer.from(csv, 'utf8'),
        mimetype: 'text/csv',
      },
    ],
    {
      passengerNames: ['Tanmay Singh'],
      filterByPassenger: true,
      startDate: '2022-05-01',
      homeAirport: 'DEL',
      unitPreference: 'both',
      useDemoData: false,
    }
  );

  assert.equal(res.flights.length, 2);
  assert.equal(res.flights[0].origin, 'DEL');
  assert.equal(res.flights[0].destination, 'SIN');
  assert.equal(res.flights[0].durationMinutes, 345);
  assert.equal(res.flights[0].airlineCode, 'SQ');
  assert.equal(res.flights[1].origin, 'SIN');
  assert.equal(res.flights[1].destination, 'BLR');
  assert.equal(res.flights[1].durationMinutes, 270);
});

test('12. IMAP host auto-detection handles Gmail, iCloud, Outlook, Yahoo, and custom domains', () => {
  assert.equal(detectImapServer('tanmay@gmail.com').host, 'imap.gmail.com');
  assert.equal(detectImapServer('user@icloud.com').host, 'imap.mail.me.com');
  assert.equal(detectImapServer('user@outlook.com').host, 'outlook.office365.com');
  assert.equal(detectImapServer('user@yahoo.co.in').host, 'imap.mail.yahoo.com');
  assert.equal(detectImapServer('me@fastmail.com').host, 'imap.fastmail.com');
  assert.equal(detectImapServer('me@company.org').host, 'imap.company.org');
  assert.equal(detectImapServer('me@company.org', 'mail.custom.net', 993).host, 'mail.custom.net');
});

test('13. Calendar iCal URL normalization converts webcal:// to https://', () => {
  assert.equal(
    normalizeIcalUrl('webcal://p123-caldav.icloud.com/published/2/abc123'),
    'https://p123-caldav.icloud.com/published/2/abc123'
  );
  assert.throws(() => normalizeIcalUrl('ftp://example.com/cal.ics'));
});

test('14. Distance-scaled flight pacing weights longer journeys higher with tight bounds', () => {
  const shortWeight = computeLegPacingWeight(217); // EDI -> BHD
  const medWeight = computeLegPacingWeight(1705); // DEL -> BLR
  const longWeight = computeLegPacingWeight(6730); // DEL -> LHR
  const ultraWeight = computeLegPacingWeight(9535); // ZRH -> LAX
  const extremeWeight = computeLegPacingWeight(20000);

  assert.ok(shortWeight >= 0.58);
  assert.ok(shortWeight < medWeight);
  assert.ok(medWeight < longWeight);
  assert.ok(longWeight < ultraWeight);
  assert.ok(extremeWeight <= 1.85);

  const flights = [
    enrichFlight({ id: 'p1', date: '2026-07-02', origin: 'EDI', destination: 'BHD', status: 'confirmed', confidence: 'high', sources: [{ type: 'manual' }] }),
    enrichFlight({ id: 'p2', date: '2026-12-29', origin: 'ZRH', destination: 'LAX', status: 'confirmed', confidence: 'high', sources: [{ type: 'manual' }] }),
  ];

  const schedule = buildPlaybackSchedule(flights, 1.2, 1.5, 3.0);
  assert.equal(schedule.segments.length, 2);
  assert.ok(schedule.segments[1].durationSec > schedule.segments[0].durationSec * 2);
  assert.equal(schedule.segments[0].startSec, 1.5);
  assert.equal(schedule.segments[1].startSec, schedule.segments[0].endSec);

  assert.equal(locateTimeInSchedule(schedule, 0.5).phase, 'intro');
  const midShort = locateTimeInSchedule(schedule, 1.5 + schedule.segments[0].durationSec * 0.5);
  assert.equal(midShort.phase, 'flight');
  assert.equal(midShort.activeIndex, 0);
  const midLong = locateTimeInSchedule(schedule, schedule.segments[1].startSec + schedule.segments[1].durationSec * 0.25);
  assert.equal(midLong.activeIndex, 1);
  assert.ok(Math.abs(midLong.legProgress - 0.25) < 0.01);
  assert.equal(locateTimeInSchedule(schedule, schedule.totalDurationSec - 0.5).phase, 'outro');

  const stats = computePassportStats(flights);
  assert.ok(stats.recommendedPlaybackSeconds > 0);
  assert.ok(stats.timeline[1].pacingWeight > stats.timeline[0].pacingWeight);
});
