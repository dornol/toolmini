--
-- PostgreSQL database dump
--



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: sales; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA sales;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account (
    id bigint NOT NULL,
    emp_id bigint,
    login character varying(30) NOT NULL
);


--
-- Name: assignment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assignment (
    emp_id bigint NOT NULL,
    project_id bigint NOT NULL,
    role character varying(20)
);


--
-- Name: badge; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge (
    id bigint NOT NULL,
    emp_id bigint NOT NULL,
    kind character varying(10) NOT NULL
);


--
-- Name: dept; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dept (
    id bigint NOT NULL,
    name character varying(50) NOT NULL
);


--
-- Name: TABLE dept; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.dept IS '부서 "본부" 포함';


--
-- Name: emp; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.emp (
    id bigint NOT NULL,
    dept_id bigint NOT NULL,
    manager_id bigint,
    email character varying(255) NOT NULL,
    salary numeric(12,2),
    hired_at timestamp with time zone
);


--
-- Name: COLUMN emp.salary; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.emp.salary IS '연봉 (원)';


--
-- Name: emp_profile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.emp_profile (
    emp_id bigint NOT NULL,
    bio text
);


--
-- Name: project; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project (
    id bigint NOT NULL,
    title character varying(100)
);


--
-- Name: seat; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.seat (
    id bigint NOT NULL,
    emp_id bigint NOT NULL
);


--
-- Name: 고객; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."고객" (
    "고객번호" bigint NOT NULL,
    "담당자" bigint,
    "이름" character varying(40) NOT NULL
);


--
-- Name: order_item; Type: TABLE; Schema: sales; Owner: -
--

CREATE TABLE sales.order_item (
    order_id bigint NOT NULL,
    line_no integer NOT NULL,
    qty integer NOT NULL
);


--
-- Name: orders; Type: TABLE; Schema: sales; Owner: -
--

CREATE TABLE sales.orders (
    id bigint NOT NULL,
    "order" integer NOT NULL,
    emp_id bigint
);


--
-- Name: shipment; Type: TABLE; Schema: sales; Owner: -
--

CREATE TABLE sales.shipment (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    line_no integer NOT NULL
);


--
-- Name: account account_emp_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_emp_id_key UNIQUE (emp_id);


--
-- Name: account account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);


--
-- Name: assignment assignment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assignment
    ADD CONSTRAINT assignment_pkey PRIMARY KEY (emp_id, project_id);


--
-- Name: badge badge_emp_kind; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge
    ADD CONSTRAINT badge_emp_kind UNIQUE (emp_id, kind);


--
-- Name: badge badge_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge
    ADD CONSTRAINT badge_pkey PRIMARY KEY (id);


--
-- Name: dept dept_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dept
    ADD CONSTRAINT dept_pkey PRIMARY KEY (id);


--
-- Name: emp emp_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.emp
    ADD CONSTRAINT emp_email_key UNIQUE (email);


--
-- Name: emp emp_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.emp
    ADD CONSTRAINT emp_pkey PRIMARY KEY (id);


--
-- Name: emp_profile emp_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.emp_profile
    ADD CONSTRAINT emp_profile_pkey PRIMARY KEY (emp_id);


--
-- Name: project project_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project
    ADD CONSTRAINT project_pkey PRIMARY KEY (id);


--
-- Name: seat seat_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seat
    ADD CONSTRAINT seat_pkey PRIMARY KEY (id);


--
-- Name: 고객 고객_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."고객"
    ADD CONSTRAINT "고객_pkey" PRIMARY KEY ("고객번호");


--
-- Name: order_item order_item_pkey; Type: CONSTRAINT; Schema: sales; Owner: -
--

ALTER TABLE ONLY sales.order_item
    ADD CONSTRAINT order_item_pkey PRIMARY KEY (order_id, line_no);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: sales; Owner: -
--

ALTER TABLE ONLY sales.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: shipment shipment_pkey; Type: CONSTRAINT; Schema: sales; Owner: -
--

ALTER TABLE ONLY sales.shipment
    ADD CONSTRAINT shipment_pkey PRIMARY KEY (id);


--
-- Name: seat_emp; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX seat_emp ON public.seat USING btree (emp_id);


--
-- Name: account account_emp_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_emp_id_fkey FOREIGN KEY (emp_id) REFERENCES public.emp(id);


--
-- Name: assignment assignment_emp_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assignment
    ADD CONSTRAINT assignment_emp_id_fkey FOREIGN KEY (emp_id) REFERENCES public.emp(id);


--
-- Name: assignment assignment_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assignment
    ADD CONSTRAINT assignment_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.project(id);


--
-- Name: badge badge_emp_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge
    ADD CONSTRAINT badge_emp_id_fkey FOREIGN KEY (emp_id) REFERENCES public.emp(id);


--
-- Name: emp emp_dept_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.emp
    ADD CONSTRAINT emp_dept_id_fkey FOREIGN KEY (dept_id) REFERENCES public.dept(id);


--
-- Name: emp emp_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.emp
    ADD CONSTRAINT emp_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.emp(id);


--
-- Name: emp_profile emp_profile_emp_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.emp_profile
    ADD CONSTRAINT emp_profile_emp_id_fkey FOREIGN KEY (emp_id) REFERENCES public.emp(id);


--
-- Name: seat seat_emp_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seat
    ADD CONSTRAINT seat_emp_id_fkey FOREIGN KEY (emp_id) REFERENCES public.emp(id);


--
-- Name: 고객 고객_담당자_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."고객"
    ADD CONSTRAINT "고객_담당자_fkey" FOREIGN KEY ("담당자") REFERENCES public.emp(id);


--
-- Name: order_item order_item_order_id_fkey; Type: FK CONSTRAINT; Schema: sales; Owner: -
--

ALTER TABLE ONLY sales.order_item
    ADD CONSTRAINT order_item_order_id_fkey FOREIGN KEY (order_id) REFERENCES sales.orders(id);


--
-- Name: orders orders_emp_id_fkey; Type: FK CONSTRAINT; Schema: sales; Owner: -
--

ALTER TABLE ONLY sales.orders
    ADD CONSTRAINT orders_emp_id_fkey FOREIGN KEY (emp_id) REFERENCES public.emp(id);


--
-- Name: shipment shipment_order_id_line_no_fkey; Type: FK CONSTRAINT; Schema: sales; Owner: -
--

ALTER TABLE ONLY sales.shipment
    ADD CONSTRAINT shipment_order_id_line_no_fkey FOREIGN KEY (order_id, line_no) REFERENCES sales.order_item(order_id, line_no);


--
-- PostgreSQL database dump complete
--


