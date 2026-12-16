# Grannjobb

Småjobb i grannskapet, utförda av ungdomar. En statisk webbplats (HTML, CSS och JavaScript) med Supabase för databas, registrering, inloggning och behörigheter.

## Filer

| Fil | Vad den gör |
| --- | --- |
| `index.html` | Sidan: inloggning, registrering, jobb, Mina jobb och Admin |
| `style.css` | Utseendet |
| `app.js` | All logik: Supabase, inloggning, jobb, betalflöde, admin |
| `config.js` | Supabase-adress, anon-nyckel och Grannjobbs Swishnummer |
| `supabase/schema.sql` | Databasen, säkerhetsreglerna och funktionerna för statusändringar |

## Kom igång

### 1. Skapa databasen
1. Öppna ditt projekt på supabase.com.
2. Gå till **SQL Editor** > **New query**.
3. Klistra in hela `supabase/schema.sql` och klicka på **Run**.

### 2. Koppla webbplatsen till Supabase
1. Gå till **Project Settings** > **API** i Supabase.
2. Kopiera **Project URL** och **anon public key** till `config.js`.
   Lägg aldrig `service_role`-nyckeln i webbplatsen.

### 3. Inställningar för inloggning
I Supabase, **Authentication**:
- **Sign In / Providers > Email**: kontrollera att e-post är påslaget och att **Confirm email** är på.
- **URL Configuration**: sätt **Site URL** till webbplatsens adress på Vercel, till exempel `https://grannjobb.vercel.app`, och lägg till samma adress under **Redirect URLs**. Annars leder bekräftelse- och lösenordsmejlen fel.

### 4. Publicera på Vercel
1. Logga in på vercel.com med ditt GitHub-konto.
2. **Add New > Project**, välj repot `grannjobb` och klicka på **Deploy**. Inga byggsteg behövs.

### 5. Gör dig själv till admin
1. Registrera dig på webbplatsen och bekräfta e-posten.
2. Kör i Supabase SQL Editor (byt till din e-post):
   ```sql
   update public.profiles set is_admin = true
   where id = (select id from auth.users where email = 'din@epost.se');
   ```
3. Logga ut och in igen. Fliken **Admin** syns nu.

## Säkerhet i korthet
- Row Level Security är påslaget på alla tabeller. Utloggade kommer inte åt något.
- Inloggade ser lediga jobb. Bokade och avslutade jobb ser bara beställaren, utföraren och admin.
- Status på ett jobb kan bara ändras via databasfunktioner som kontrollerar vem som gör vad. Bara utföraren kan markera ett jobb som klart, bara beställaren kan markera det som betalt och bara admin kan markera det som utbetalt.
- Avgiften (10 %) räknas ut i databasen och går inte att fuska med från webbläsaren.
- Swishnummer kan bara läsas av personen själv och av admin.
- Ingen kan göra sig själv till admin eller ändra sitt födelseår.
- Databasen kontrollerar åldersgränsen och att Swishnummer finns innan ett jobb kan tas.
