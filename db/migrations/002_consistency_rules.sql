-- Migration 002: Enforce single active rental per user and maintenance-aware vehicle release trigger

CREATE UNIQUE INDEX IF NOT EXISTS idx_kiralama_aktif_kullanici
    ON public.kiralama (kullanici_id)
    WHERE bitis_zamani IS NULL;

CREATE OR REPLACE PROCEDURE public.kiralama_baslat_proseduru(
    IN p_kullanici_id INTEGER,
    IN p_arac_id INTEGER,
    IN p_surus_modu VARCHAR DEFAULT 'Standart',
    INOUT p_kiralama_id BIGINT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_durum VARCHAR(20);
    v_batarya NUMERIC(5, 2);
    v_tur_adi VARCHAR(50);
    v_acilis_ucreti NUMERIC(10, 2);
    v_bakiye NUMERIC(10, 2);
    v_rezerve_kullanici_id INTEGER;
    v_rezerve_bitis TIMESTAMPTZ;
    v_mevcut_kiralama BIGINT;
BEGIN
    SELECT a.durum, a.batarya_seviyesi, at.tur_adi, fm.acilis_ucreti, a.rezerve_kullanici_id, a.rezerve_bitis_zamani
    INTO v_durum, v_batarya, v_tur_adi, v_acilis_ucreti, v_rezerve_kullanici_id, v_rezerve_bitis
    FROM public.arac a
    JOIN public.aracturu at ON a.tur_id = at.tur_id
    JOIN public.fiyatlandirmamodelleri fm ON a.fiyat_model_id = fm.model_id
    WHERE a.arac_id = p_arac_id
    FOR UPDATE OF a;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Araç bulunamadı (ID: %).', p_arac_id
            USING ERRCODE = 'P0002';
    END IF;

    IF v_durum = 'rezerve' THEN
        IF v_rezerve_bitis > CURRENT_TIMESTAMP AND v_rezerve_kullanici_id IS DISTINCT FROM p_kullanici_id THEN
            RAISE EXCEPTION 'Bu araç şu anda başka bir kullanıcı tarafından rezerve edilmiş.'
                USING ERRCODE = 'P0001';
        END IF;
    ELSIF v_durum <> 'bos' THEN
        RAISE EXCEPTION 'Araç şu anda kiralanamaz (mevcut durum: %).', v_durum
            USING ERRCODE = 'P0001';
    END IF;

    IF v_tur_adi = 'Scooter' AND (v_batarya IS NULL OR v_batarya <= 20.00) THEN
        RAISE EXCEPTION 'Araç bataryası kritik seviyede (%). Kiralanamaz.', COALESCE(v_batarya, 0)
            USING ERRCODE = 'P0001';
    END IF;

    SELECT bakiye INTO v_bakiye
    FROM public.kullanici
    WHERE kullanici_id = p_kullanici_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Kullanıcı bulunamadı (ID: %).', p_kullanici_id
            USING ERRCODE = 'P0002';
    END IF;

    SELECT kiralama_id INTO v_mevcut_kiralama
    FROM public.kiralama
    WHERE kullanici_id = p_kullanici_id AND bitis_zamani IS NULL
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Zaten devam eden bir kiralamanız bulunuyor (Kiralama #%). Önce mevcut sürüşü sonlandırın.', v_mevcut_kiralama
            USING ERRCODE = 'P0001';
    END IF;

    IF v_bakiye < v_acilis_ucreti THEN
        RAISE EXCEPTION 'Yetersiz bakiye (mevcut: % TL, minimum açılış ücreti: % TL).', v_bakiye, v_acilis_ucreti
            USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.kiralama (kullanici_id, arac_id, surus_modu, baslangic_zamani)
    VALUES (p_kullanici_id, p_arac_id, COALESCE(p_surus_modu, 'Standart'), CURRENT_TIMESTAMP)
    RETURNING kiralama_id INTO p_kiralama_id;

    UPDATE public.arac
    SET durum = 'kiralandi',
        rezerve_kullanici_id = NULL,
        rezerve_bitis_zamani = NULL
    WHERE arac_id = p_arac_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.kiralama_bitince_araci_bosa_cikar()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_has_open_ticket BOOLEAN;
    v_tur_adi VARCHAR(50);
    v_batarya NUMERIC(5, 2);
    v_next_status VARCHAR(20);
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM public.servis_talepleri
        WHERE arac_id = NEW.arac_id AND durum IN ('acik', 'serviste')
    ) INTO v_has_open_ticket;

    SELECT at.tur_adi, a.batarya_seviyesi
    INTO v_tur_adi, v_batarya
    FROM public.arac a
    JOIN public.aracturu at ON a.tur_id = at.tur_id
    WHERE a.arac_id = NEW.arac_id;

    IF v_has_open_ticket OR (v_tur_adi = 'Scooter' AND v_batarya IS NOT NULL AND v_batarya <= 15.00) THEN
        v_next_status := 'bakim';
    ELSE
        v_next_status := 'bos';
    END IF;

    UPDATE public.arac
    SET durum = v_next_status,
        rezerve_kullanici_id = NULL,
        rezerve_bitis_zamani = NULL
    WHERE arac_id = NEW.arac_id;

    RETURN NEW;
END;
$$;
